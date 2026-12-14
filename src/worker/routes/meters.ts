import { Hono } from "hono";
import { ZONES_BY_METHOD } from "../../shared/calc.ts";
import { meterCreateSchema, meterReplaceSchema, meterUpdateSchema } from "../../shared/schemas.ts";
import type { CalcMethod, Meter } from "../../shared/types.ts";
import type { AppEnv } from "../auth.ts";
import { body, bool, HttpError, idParam, notFound, setClause } from "../http.ts";
import { getService } from "../repo.ts";

type Initials = { initial_single_milli?: number | null; initial_day_milli?: number | null; initial_night_milli?: number | null };
const INITIAL_KEYS = ["initial_single_milli", "initial_day_milli", "initial_night_milli"] as const;
const COLUMNS = ["label", "serial_number", "installed_on", ...INITIAL_KEYS] as const;

/**
 * A meter needs a starting value for each zone its service is read in
 * (single, or day + night) and none for the others.
 */
function initialsProblems(method: CalcMethod, v: Initials): { path: string; code: string }[] {
  if (method === "manual_amount") return [{ path: "flat_service_id", code: "service_not_metered" }];
  const zones = ZONES_BY_METHOD[method];
  return INITIAL_KEYS.flatMap((key) => {
    const zone = key.replace("initial_", "").replace("_milli", "") as "single" | "day" | "night";
    const value = v[key];
    if (zones.includes(zone) && (value === undefined || value === null)) return [{ path: key, code: "required" }];
    if (!zones.includes(zone) && value !== undefined && value !== null) return [{ path: key, code: "not_allowed" }];
    return [];
  });
}

const fail = (issues: { path: string; code: string }[]) => {
  if (issues.length) throw new HttpError(400, "validation_error", { issues });
};

async function getMeter(db: D1Database, id: number): Promise<Meter> {
  const row = await db
    .prepare("SELECT m.*, (SELECT COUNT(*) FROM readings r WHERE r.meter_id = m.id) AS reading_count FROM meters m WHERE m.id = ?")
    .bind(id)
    .first<Record<string, unknown>>();
  if (!row) throw notFound();
  return { ...(row as unknown as Meter), is_active: bool(row.is_active) };
}

const INSERT_SQL = `INSERT INTO meters (flat_service_id, label, serial_number, installed_on, initial_single_milli, initial_day_milli, initial_night_milli)
                    VALUES (?, ?, ?, ?, ?, ?, ?)`;
const insertValues = (serviceId: number, m: { label: string; serial_number: string | null; installed_on: string } & Initials) => [
  serviceId,
  m.label,
  m.serial_number,
  m.installed_on,
  m.initial_single_milli ?? null,
  m.initial_day_milli ?? null,
  m.initial_night_milli ?? null,
];

export const meters = new Hono<AppEnv>()
  .post("/", async (c) => {
    const input = await body(c, meterCreateSchema);
    const service = await getService(c.env.DB, input.flat_service_id).catch(() => {
      throw new HttpError(400, "validation_error", { issues: [{ path: "flat_service_id", code: "not_found" }] });
    });
    fail(initialsProblems(service.calc_method, input));
    const row = await c.env.DB.prepare(`${INSERT_SQL} RETURNING id`).bind(...insertValues(service.id, input)).first<{ id: number }>();
    return c.json(await getMeter(c.env.DB, row!.id), 201);
  })
  .patch("/:id", async (c) => {
    const id = idParam(c);
    const patch = await body(c, meterUpdateSchema);
    const meter = await getMeter(c.env.DB, id);
    const changesInitials = INITIAL_KEYS.some((k) => patch[k] !== undefined && patch[k] !== meter[k]);
    // Saved entries were calculated from these starting values: don't change them underneath.
    if (changesInitials && meter.reading_count > 0) throw new HttpError(409, "meter_has_readings");
    if (changesInitials) {
      const service = await getService(c.env.DB, meter.flat_service_id);
      fail(initialsProblems(service.calc_method, { ...meter, ...patch }));
    }
    const { sql, values } = setClause(patch, COLUMNS);
    if (sql) await c.env.DB.prepare(`UPDATE meters SET ${sql} WHERE id = ?`).bind(...values, id).run();
    return c.json(await getMeter(c.env.DB, id));
  })
  .post("/:id/replace", async (c) => {
    const id = idParam(c);
    const input = await body(c, meterReplaceSchema);
    const db = c.env.DB;
    const old = await getMeter(db, id);
    if (!old.is_active) throw new HttpError(409, "meter_not_active");
    const service = await getService(db, old.flat_service_id);
    fail(initialsProblems(service.calc_method, input));
    if (input.installed_on < old.installed_on) fail([{ path: "installed_on", code: "before_old_meter" }]);

    // One transaction: add the new meter, retire the old one and point it at the new one.
    await db.batch([
      db.prepare(INSERT_SQL).bind(...insertValues(old.flat_service_id, input)),
      db.prepare("UPDATE meters SET is_active = 0, replaced_by_meter_id = last_insert_rowid() WHERE id = ?").bind(id),
    ]);
    const retired = await getMeter(db, id);
    return c.json({ old: retired, new: await getMeter(db, retired.replaced_by_meter_id!) }, 201);
  });
