import { Hono } from "hono";
import { ZONES_BY_METHOD, calculateEntry } from "../../shared/calc.ts";
import { todayInKyiv } from "../../shared/money.ts";
import { entryCreateSchema, entryPaidSchema, entryPreviewSchema, entryUpdateSchema } from "../../shared/schemas.ts";
import type { Entry, EntrySaved } from "../../shared/types.ts";
import type { AppEnv } from "../auth.ts";
import {
  applyUpdates,
  describeUpdates,
  getEntry,
  getServiceRow,
  historyFor,
  insertReadingStmts,
  listEntries,
  loadContext,
  planDelete,
  planSave,
  type ReadingIn,
} from "../entries.ts";
import { body, HttpError, idParam } from "../http.ts";

const invalid = (path: string, code: string) => new HttpError(400, "validation_error", { issues: [{ path, code }] });

/** Paid → keep or set the payment date (today if none); unpaid → no date. */
function paidOn(isPaid: boolean, given: string | null | undefined, previous: string | null): string | null {
  if (!isPaid) return null;
  return given ?? previous ?? todayInKyiv();
}

/** Meters a saved entry was read from (they may have been replaced since). */
const meterIdsOf = (e: Entry) => [...new Set(e.readings.map((r) => r.meter_id))];

export const entries = new Hono<AppEnv>()
  .get("/", async (c) => {
    const num = (k: string) => {
      const v = c.req.query(k);
      return v && /^\d+$/.test(v) ? Number(v) : undefined;
    };
    const year = c.req.query("year");
    return c.json(
      await listEntries(c.env.DB, {
        flatId: num("flat_id"),
        serviceId: num("service_id"),
        year: year && /^\d{4}$/.test(year) ? year : undefined,
      }),
    );
  })
  .get("/:id", async (c) => c.json(await getEntry(c.env.DB, idParam(c))))

  // The calculation for the form, without saving anything.
  .post("/preview", async (c) => {
    const input = await body(c, entryPreviewSchema);
    const db = c.env.DB;
    const service = await getServiceRow(db, input.flat_service_id);
    if (service.calc_method === "manual_amount") throw invalid("flat_service_id", "service_not_metered");
    const existing = input.entry_id ? await getEntry(db, input.entry_id) : null;
    const ctx = await loadContext(db, service, existing?.readings.length ? meterIdsOf(existing) : "active");
    const result = calculateEntry({
      method: service.calc_method,
      checkedOn: input.checked_on,
      entryId: input.entry_id,
      meters: ctx.meters,
      readings: input.readings.map((r) => ({ meterId: r.meter_id, zone: r.zone, valueMilli: r.value_milli })),
      history: historyFor(ctx, input.entry_id),
      tariffs: ctx.tariffs,
    });
    return c.json(result);
  })

  .post("/", async (c) => {
    const input = await body(c, entryCreateSchema);
    const db = c.env.DB;
    const user = c.get("user");
    const service = await getServiceRow(db, input.flat_service_id);
    const isPaid = input.is_paid ?? false;
    const newId = (await db.prepare("SELECT COALESCE(MAX(id), 0) + 1 AS id FROM entries").first<{ id: number }>())!.id;
    const insertEntry = (amountKop: number) =>
      db
        .prepare(
          `INSERT INTO entries (id, flat_service_id, checked_on, amount_kop, is_paid, paid_on, comment, created_by, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(newId, service.id, input.checked_on, amountKop, isPaid ? 1 : 0, paidOn(isPaid, input.paid_on, null), input.comment ?? null, user.id, user.id);

    let saved: EntrySaved;
    if (service.calc_method === "manual_amount") {
      if (input.readings?.length) throw invalid("readings", "not_allowed");
      if (input.amount_kop === undefined) throw invalid("amount_kop", "required");
      await insertEntry(input.amount_kop).run();
      saved = { entry: await getEntry(db, newId), recalculated: [] };
    } else {
      if (input.amount_kop !== undefined) throw invalid("amount_kop", "not_allowed");
      if (!input.readings?.length) throw invalid("readings", "required");
      const ctx = await loadContext(db, service, "active");
      const plan = planSave(ctx, newId, input.checked_on, input.readings);
      const recalculated = await describeUpdates(db, ctx, plan.updates);
      // One transaction: the entry, its readings, and the entries after it.
      await db.batch([insertEntry(plan.totalKop), ...insertReadingStmts(db, newId, plan.lines, input.readings), ...applyUpdates(db, plan.updates, user.id)]);
      saved = { entry: await getEntry(db, newId), recalculated };
    }
    return c.json(saved, 201);
  })

  .patch("/:id", async (c) => {
    const id = idParam(c);
    const input = await body(c, entryUpdateSchema);
    const db = c.env.DB;
    const user = c.get("user");
    const entry = await getEntry(db, id);
    const service = await getServiceRow(db, entry.flat_service_id);

    const checkedOn = input.checked_on ?? entry.checked_on;
    const isPaid = input.is_paid ?? entry.is_paid;
    const fields = {
      checked_on: checkedOn,
      is_paid: isPaid ? 1 : 0,
      paid_on: paidOn(isPaid, input.paid_on, entry.paid_on),
      comment: input.comment !== undefined ? input.comment : entry.comment,
    };
    const updateEntry = (amountKop: number) =>
      db
        .prepare(
          `UPDATE entries SET checked_on = ?, amount_kop = ?, is_paid = ?, paid_on = ?, comment = ?,
                  updated_at = datetime('now'), updated_by = ? WHERE id = ?`,
        )
        .bind(fields.checked_on, amountKop, fields.is_paid, fields.paid_on, fields.comment, user.id, id);

    const metered = service.calc_method !== "manual_amount";
    const recalc = metered && (input.readings !== undefined || (checkedOn !== entry.checked_on && entry.readings.length > 0));
    if (!metered && input.readings !== undefined) throw invalid("readings", "not_allowed");
    if (metered && input.amount_kop !== undefined) throw invalid("amount_kop", "not_allowed");

    let recalculated: EntrySaved["recalculated"] = [];
    if (recalc) {
      // Saved with another calculation method: only comment, payment and amount-free fields can change.
      const zones = ZONES_BY_METHOD[service.calc_method];
      if (entry.readings.some((r) => !zones.includes(r.zone))) throw new HttpError(409, "entry_method_changed");
      const readings: ReadingIn[] =
        input.readings ?? entry.readings.map((r) => ({ meter_id: r.meter_id, zone: r.zone, value_milli: r.value_milli, source: r.source }));
      const ctx = await loadContext(db, service, entry.readings.length ? meterIdsOf(entry) : "active");
      const plan = planSave(ctx, id, checkedOn, readings);
      recalculated = await describeUpdates(db, ctx, plan.updates);
      await db.batch([
        db.prepare("DELETE FROM readings WHERE entry_id = ?").bind(id),
        ...insertReadingStmts(db, id, plan.lines, readings),
        updateEntry(plan.totalKop),
        ...applyUpdates(db, plan.updates, user.id),
      ]);
    } else {
      await updateEntry(metered ? entry.amount_kop : (input.amount_kop ?? entry.amount_kop)).run();
    }
    return c.json({ entry: await getEntry(db, id), recalculated } satisfies EntrySaved);
  })

  .patch("/:id/paid", async (c) => {
    const id = idParam(c);
    const input = await body(c, entryPaidSchema);
    const entry = await getEntry(c.env.DB, id);
    await c.env.DB.prepare("UPDATE entries SET is_paid = ?, paid_on = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ?")
      .bind(input.is_paid ? 1 : 0, paidOn(input.is_paid, input.paid_on, entry.paid_on), c.get("user").id, id)
      .run();
    return c.json(await getEntry(c.env.DB, id));
  })

  // Soft delete; later entries of the same meters count from the reading before it.
  .delete("/:id", async (c) => {
    const id = idParam(c);
    const db = c.env.DB;
    const user = c.get("user");
    const entry = await getEntry(db, id);
    const markDeleted = db.prepare("UPDATE entries SET deleted_at = datetime('now'), updated_by = ? WHERE id = ?").bind(user.id, id);
    if (entry.readings.length === 0) {
      await markDeleted.run();
      return c.json({ recalculated: [] });
    }
    const service = await getServiceRow(db, entry.flat_service_id);
    const ctx = await loadContext(db, service, meterIdsOf(entry));
    const updates = planDelete(ctx, id);
    const recalculated = await describeUpdates(db, ctx, updates);
    await db.batch([markDeleted, ...applyUpdates(db, updates, user.id)]);
    return c.json({ recalculated });
  });
