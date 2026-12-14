import { Hono } from "hono";
import { serviceCreateSchema, serviceUpdateSchema, unitProblem } from "../../shared/schemas.ts";
import type { AppEnv } from "../auth.ts";
import { previousValue, tariffOn, ZONES_BY_METHOD } from "../../shared/calc.ts";
import type { PreviousValues } from "../../shared/types.ts";
import { getEntry, getServiceRow, loadContext } from "../entries.ts";
import { body, HttpError, idParam, setClause } from "../http.ts";
import { getBillKind, getFlat, getService } from "../repo.ts";

const COLUMNS = ["custom_name", "calc_method", "unit", "is_visible", "sort_order", "notes"] as const;

export const services = new Hono<AppEnv>()
  .get("/:id", async (c) => c.json(await getService(c.env.DB, idParam(c))))
  .get("/:id/meters", async (c) => c.json((await getService(c.env.DB, idParam(c))).meters))
  .get("/:id/tariffs", async (c) => c.json((await getService(c.env.DB, idParam(c))).tariffs))
  // For the entry form: previous value of every meter and zone before `date`, and the prices on `date`.
  .get("/:id/previous", async (c) => {
    const db = c.env.DB;
    const service = await getServiceRow(db, idParam(c));
    const date = c.req.query("date") ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "validation_error", { issues: [{ path: "date", code: "invalid_date" }] });
    const entryIdRaw = c.req.query("entry_id");
    const entry = entryIdRaw && /^\d+$/.test(entryIdRaw) ? await getEntry(db, Number(entryIdRaw)) : null;
    if (entry && entry.flat_service_id !== service.id) throw new HttpError(400, "validation_error", { issues: [{ path: "entry_id", code: "invalid" }] });

    const zones = ZONES_BY_METHOD[service.calc_method];
    const meterIds = entry?.readings.length ? [...new Set(entry.readings.map((r) => r.meter_id))] : "active";
    const ctx = await loadContext(db, service, meterIds);
    const history = ctx.saved.filter((r) => r.entryId !== entry?.id);
    const at = { checkedOn: date, entryId: entry?.id };
    const result: PreviousValues = {
      flat_service_id: service.id,
      calc_method: service.calc_method,
      unit: service.unit,
      date,
      meters: ctx.meters.map((m) => ({
        id: m.id,
        label: m.label,
        zones: zones.map((zone) => {
          const prev = previousValue(m, zone, at, history);
          return { zone, prev_milli: prev?.valueMilli ?? null, prev_date: prev?.source.kind === "reading" ? prev.source.checkedOn : null };
        }),
      })),
      prices: Object.fromEntries(zones.map((z) => [z, tariffOn(ctx.tariffs, z, date)?.priceE4 ?? null])),
    };
    return c.json(result);
  })
  .post("/", async (c) => {
    const input = await body(c, serviceCreateSchema);
    const db = c.env.DB;
    await getFlat(db, input.flat_id).catch(() => {
      throw new HttpError(400, "validation_error", { issues: [{ path: "flat_id", code: "not_found" }] });
    });
    const kind = await getBillKind(db, input.bill_kind_id).catch(() => {
      throw new HttpError(400, "validation_error", { issues: [{ path: "bill_kind_id", code: "not_found" }] });
    });
    const method = input.calc_method ?? kind.default_calc_method;
    const unit = input.unit !== undefined ? input.unit : method === "manual_amount" ? null : kind.default_unit;
    const problem = unitProblem(method, unit);
    if (problem) throw new HttpError(400, "validation_error", { issues: [{ path: "unit", code: problem }] });

    // The UNIQUE constraint can't see NULL custom names as equal, so check null-safely.
    const duplicate = await db
      .prepare("SELECT 1 FROM flat_services WHERE flat_id = ? AND bill_kind_id = ? AND custom_name IS ?")
      .bind(input.flat_id, input.bill_kind_id, input.custom_name)
      .first();
    if (duplicate) throw new HttpError(409, "service_exists");

    const sortOrder =
      input.sort_order ??
      ((await db.prepare("SELECT COALESCE(MAX(sort_order), 0) + 10 AS n FROM flat_services WHERE flat_id = ?").bind(input.flat_id).first<{ n: number }>())?.n ?? 0);
    const row = await db
      .prepare(
        `INSERT INTO flat_services (flat_id, bill_kind_id, custom_name, calc_method, unit, is_visible, sort_order, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .bind(input.flat_id, input.bill_kind_id, input.custom_name, method, unit, input.is_visible === false ? 0 : 1, sortOrder, input.notes)
      .first<{ id: number }>();
    return c.json(await getService(db, row!.id), 201);
  })
  .patch("/:id", async (c) => {
    const id = idParam(c);
    const { confirm_method_change, ...patch } = await body(c, serviceUpdateSchema);
    const db = c.env.DB;
    const current = await getService(db, id);

    const method = patch.calc_method ?? current.calc_method;
    const methodChanged = method !== current.calc_method;
    if (methodChanged && current.entry_count > 0 && !confirm_method_change) {
      // Old entries keep the amounts they were saved with; the UI asks the user to confirm.
      throw new HttpError(409, "method_change_needs_confirm", { entry_count: current.entry_count });
    }
    let unit = patch.unit !== undefined ? patch.unit : current.unit;
    if (method === "manual_amount" && patch.unit === undefined) unit = null;
    if (method !== "manual_amount" && unit === null && patch.unit === undefined) {
      unit = (await getBillKind(db, current.bill_kind_id)).default_unit;
    }
    const problem = unitProblem(method, unit);
    if (problem) throw new HttpError(400, "validation_error", { issues: [{ path: "unit", code: problem }] });

    if (patch.custom_name !== undefined && patch.custom_name !== current.custom_name) {
      const duplicate = await db
        .prepare("SELECT 1 FROM flat_services WHERE flat_id = ? AND bill_kind_id = ? AND custom_name IS ? AND id != ?")
        .bind(current.flat_id, current.bill_kind_id, patch.custom_name, id)
        .first();
      if (duplicate) throw new HttpError(409, "service_exists");
    }

    const { sql, values } = setClause({ ...patch, calc_method: method, unit }, COLUMNS);
    await db.prepare(`UPDATE flat_services SET ${sql} WHERE id = ?`).bind(...values, id).run();
    return c.json(await getService(db, id));
  });
