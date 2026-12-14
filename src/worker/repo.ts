// Reads shared by several routes. Rows come back with booleans as true/false.
import type { BillKind, Flat, FlatService, Meter, Tariff } from "../shared/types.ts";
import { bool, notFound } from "./http.ts";

type Row = Record<string, unknown>;

export const toBillKind = (r: Row): BillKind => ({ ...(r as unknown as BillKind), archived: bool(r.archived) });
export const toFlat = (r: Row): Flat => ({ ...(r as unknown as Flat), archived: bool(r.archived) });
const toMeter = (r: Row): Meter => ({ ...(r as unknown as Meter), is_active: bool(r.is_active) });
const toTariff = (r: Row): Tariff => ({ ...(r as unknown as Tariff), deletable: bool(r.deletable) });

export async function getBillKind(db: D1Database, id: number): Promise<BillKind> {
  const row = await db.prepare("SELECT * FROM bill_kinds WHERE id = ?").bind(id).first<Row>();
  if (!row) throw notFound();
  return toBillKind(row);
}

export async function getFlat(db: D1Database, id: number): Promise<Flat> {
  const row = await db
    .prepare("SELECT id, name, address, notes, sort_order, archived FROM flats WHERE id = ?")
    .bind(id)
    .first<Row>();
  if (!row) throw notFound();
  return toFlat(row);
}

const METERS_SQL = `
  SELECT m.*, (SELECT COUNT(*) FROM readings r WHERE r.meter_id = m.id) AS reading_count
  FROM meters m WHERE m.flat_service_id IN (SELECT value FROM json_each(?))
  ORDER BY m.is_active DESC, m.id`;

// A tariff is in use when a saved (non-deleted) entry of its service, read in its
// zone, falls between its effective date and the next tariff's of that zone.
const TARIFFS_SQL = `
  SELECT t.*, NOT EXISTS (
    SELECT 1 FROM entries e JOIN readings r ON r.entry_id = e.id
    WHERE e.flat_service_id = t.flat_service_id AND e.deleted_at IS NULL AND r.zone = t.zone
      AND e.checked_on >= t.effective_from
      AND e.checked_on < COALESCE((
        SELECT MIN(t2.effective_from) FROM tariffs t2
        WHERE t2.flat_service_id = t.flat_service_id AND t2.zone = t.zone AND t2.effective_from > t.effective_from
      ), '9999-12-31')
  ) AS deletable
  FROM tariffs t WHERE t.flat_service_id IN (SELECT value FROM json_each(?))
  ORDER BY t.zone, t.effective_from DESC`;

/** Services of one flat (or one service), each with its meters and tariff history. */
export async function loadServices(db: D1Database, where: { flatId: number } | { serviceId: number }): Promise<FlatService[]> {
  const filter = "flatId" in where ? "s.flat_id = ?" : "s.id = ?";
  const { results } = await db
    .prepare(
      `SELECT s.id, s.flat_id, s.bill_kind_id, k.code AS bill_kind_code, k.name_uk AS bill_kind_name_uk, k.name_en AS bill_kind_name_en,
              s.custom_name, s.calc_method, s.unit, s.is_visible, s.sort_order, s.notes,
              (SELECT COUNT(*) FROM entries e WHERE e.flat_service_id = s.id AND e.deleted_at IS NULL) AS entry_count
       FROM flat_services s JOIN bill_kinds k ON k.id = s.bill_kind_id
       WHERE ${filter} ORDER BY s.sort_order, s.id`,
    )
    .bind("flatId" in where ? where.flatId : where.serviceId)
    .all<Row>();
  if (results.length === 0) return [];

  const ids = JSON.stringify(results.map((r) => r.id));
  const [meters, tariffs] = await db.batch<Row>([db.prepare(METERS_SQL).bind(ids), db.prepare(TARIFFS_SQL).bind(ids)]);
  return results.map((r) => ({
    ...(r as unknown as FlatService),
    is_visible: bool(r.is_visible),
    meters: meters!.results.filter((m) => m.flat_service_id === r.id).map(toMeter),
    tariffs: tariffs!.results.filter((t) => t.flat_service_id === r.id).map(toTariff),
  }));
}

export async function getService(db: D1Database, id: number): Promise<FlatService> {
  const [service] = await loadServices(db, { serviceId: id });
  if (!service) throw notFound();
  return service;
}
