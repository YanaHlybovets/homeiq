// Meter photo → reading with a Workers AI vision model (docs/plan.md, section 8).
// The model only suggests: the server checks the number, and the form asks the
// user to confirm it. Photos are never stored.
import { parseMilli } from "../shared/money.ts";
import type { MeterReading, Unit, Zone } from "../shared/types.ts";

/** Swappable in tests, so they never call the real model. */
export const aiDeps: { run: (env: Cloudflare.Env, model: string, input: object) => Promise<unknown> } = {
  run: (env, model, input) => env.AI.run(model as keyof AiModels, input as never),
};

const ZONE_HINT: Record<Zone, string> = {
  single: "The meter has a single register.",
  day: "Read the DAY register: on Ukrainian two-zone electricity meters it is T1 (sometimes shown as 1.8.1). Ignore T2 and the total.",
  night: "Read the NIGHT register: on Ukrainian two-zone electricity meters it is T2 (sometimes shown as 1.8.2). Ignore T1 and the total.",
};

export function buildPrompt(unit: Unit | null, zone: Zone): string {
  const kind =
    unit === "m3"
      ? `This is a water meter (cubic metres). The BLACK digits on white are whole cubic metres; the RED digits (or digits on a red background) are decimals: usually 3 red digits = thousandths of a cubic metre. Put a decimal point between the black and the red digits. Ignore the small red dials and the serial number.`
      : unit === "kwh"
        ? `This is an electricity meter (kWh). Read the main display. On a mechanical drum counter, the last digit in a red or differently coloured window is the tenths. On an LCD, copy the decimal point as shown. Ignore the serial number, date, time and other codes.`
        : "This is a utility meter.";
  return [
    "You read utility meters from photos. Return ONLY JSON matching the schema.",
    kind,
    ZONE_HINT[zone],
    'Put the reading in "value" as digits with a "." decimal point (for example "126.354"); keep leading zeros out. If you cannot read every digit with confidence, give your best reading and set "confidence" to "low"; if you cannot read it at all, set "value" to "".',
    'In "notes", briefly say what you saw (in English).',
  ].join("\n");
}

const RESPONSE_SCHEMA = {
  type: "json_schema",
  json_schema: {
    type: "object",
    properties: {
      value: { type: "string" },
      confidence: { type: "string", enum: ["high", "medium", "low"] },
      notes: { type: "string" },
    },
    required: ["value", "confidence", "notes"],
  },
};

/** Pulls {value, confidence, notes} out of whatever shape the model answered in. */
export function extractAnswer(out: unknown): { value: string; confidence: string; notes: string } | null {
  let candidate: unknown = out;
  if (candidate && typeof candidate === "object" && "response" in candidate) candidate = (candidate as { response: unknown }).response;
  if (candidate && typeof candidate === "object" && "choices" in candidate) {
    candidate = (candidate as { choices: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
  }
  if (typeof candidate === "string") {
    const json = candidate.slice(candidate.indexOf("{"), candidate.lastIndexOf("}") + 1);
    try {
      candidate = JSON.parse(json);
    } catch {
      return null;
    }
  }
  if (!candidate || typeof candidate !== "object") return null;
  const c = candidate as Record<string, unknown>;
  return { value: String(c.value ?? ""), confidence: String(c.confidence ?? "low"), notes: String(c.notes ?? "") };
}

/**
 * Turns the model's answer into a checked suggestion: it must be a number,
 * not lower than the previous reading, and not an implausible jump
 * (over 10× the average monthly consumption).
 */
export function checkReading(answer: { value: string; confidence: string; notes: string }, prevMilli: number | null, avgConsumptionMilli: number | null): MeterReading {
  const raw = answer.value.trim();
  const confidence = (["high", "medium", "low"].includes(answer.confidence) ? answer.confidence : "low") as MeterReading["confidence"];
  const base = { raw, notes: answer.notes.slice(0, 300) };
  const cleaned = raw.replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return { ...base, value_milli: null, confidence: "low", reason: "unreadable" };
  const [whole, frac = ""] = cleaned.split(".");
  if (frac.length > 3) {
    // More decimals than we store: keep 3, but make the user look closely.
    return { ...base, value_milli: parseMilli(`${whole}.${frac.slice(0, 3)}`), confidence: "low", reason: "too_many_decimals" };
  }
  const value = parseMilli(cleaned);
  if (value === null) return { ...base, value_milli: null, confidence: "low", reason: "unreadable" };
  if (prevMilli !== null && value < prevMilli) return { ...base, value_milli: value, confidence: "low", reason: "below_previous" };
  if (prevMilli !== null && avgConsumptionMilli && avgConsumptionMilli > 0 && value - prevMilli > 10 * avgConsumptionMilli) {
    return { ...base, value_milli: value, confidence: "low", reason: "implausible_jump" };
  }
  return { ...base, value_milli: value, confidence, reason: null };
}

export async function recognise(env: Cloudflare.Env, image: string, unit: Unit | null, zone: Zone): Promise<unknown> {
  return aiDeps.run(env, env.AI_MODEL, {
    messages: [
      { role: "system", content: buildPrompt(unit, zone) },
      {
        role: "user",
        content: [
          { type: "text", text: "Read this meter." },
          { type: "image_url", image_url: { url: image } },
        ],
      },
    ],
    response_format: RESPONSE_SCHEMA,
    max_tokens: 300,
    temperature: 0,
  });
}
