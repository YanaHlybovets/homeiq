import { Hono } from "hono";
import { readMeterSchema } from "../../shared/schemas.ts";
import type { Unit } from "../../shared/types.ts";
import { checkReading, extractAnswer, recognise } from "../ai.ts";
import type { AppEnv } from "../auth.ts";
import { body, HttpError } from "../http.ts";

/** Workers AI's free allocation resets at 00:00 UTC, so the cap counts UTC days too. */
const utcDay = () => new Date().toISOString().slice(0, 10);

export const ai = new Hono<AppEnv>()
  .get("/status", async (c) => {
    const cap = Number(c.env.AI_DAILY_CAP) || 0;
    const row = await c.env.DB.prepare("SELECT calls FROM ai_usage WHERE day = ?").bind(utcDay()).first<{ calls: number }>();
    const used = row?.calls ?? 0;
    return c.json({ used, cap, remaining: Math.max(0, cap - used) });
  })
  .post("/read-meter", async (c) => {
    const input = await body(c, readMeterSchema);
    const db = c.env.DB;
    const meter = await db
      .prepare("SELECT m.id, s.unit, s.calc_method FROM meters m JOIN flat_services s ON s.id = m.flat_service_id WHERE m.id = ?")
      .bind(input.meter_id)
      .first<{ id: number; unit: Unit | null; calc_method: string }>();
    if (!meter) throw new HttpError(400, "validation_error", { issues: [{ path: "meter_id", code: "not_found" }] });

    // Count the call first (atomically, never past the cap), then ask the model.
    const cap = Number(c.env.AI_DAILY_CAP) || 0;
    const counted = await db
      .prepare(
        `INSERT INTO ai_usage (day, calls) VALUES (?, 1)
         ON CONFLICT (day) DO UPDATE SET calls = calls + 1 WHERE calls < ?
         RETURNING calls`,
      )
      .bind(utcDay(), cap)
      .first<{ calls: number }>();
    if (!counted || cap <= 0 || counted.calls > cap) throw new HttpError(429, "ai_daily_cap", { cap });

    // Average consumption of this meter and zone (last 12 saved readings), for the plausibility check.
    const avg = await db
      .prepare(
        `SELECT AVG(consumption_milli) AS a FROM (
           SELECT r.consumption_milli FROM readings r JOIN entries e ON e.id = r.entry_id
           WHERE r.meter_id = ? AND r.zone = ? AND e.deleted_at IS NULL ORDER BY e.checked_on DESC LIMIT 12)`,
      )
      .bind(meter.id, input.zone)
      .first<{ a: number | null }>();

    let out: unknown;
    try {
      out = await recognise(c.env, input.image, meter.unit, input.zone);
    } catch (err) {
      // Free allocation used up, model unavailable, …: manual entry still works.
      console.warn(JSON.stringify({ event: "ai_failed", message: String(err).slice(0, 200) }));
      throw new HttpError(503, "ai_unavailable");
    }
    const answer = extractAnswer(out);
    if (!answer) return c.json(checkReading({ value: "", confidence: "low", notes: "" }, input.prev_milli, null));
    return c.json(checkReading(answer, input.prev_milli, avg?.a ? Math.round(avg.a) : null));
  });
