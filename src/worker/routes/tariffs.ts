import { Hono } from "hono";
import { ZONES_BY_METHOD } from "../../shared/calc.ts";
import { tariffCreateSchema } from "../../shared/schemas.ts";
import type { AppEnv } from "../auth.ts";
import { body, HttpError, idParam, notFound } from "../http.ts";
import { getService } from "../repo.ts";

export const tariffs = new Hono<AppEnv>()
  .post("/", async (c) => {
    const input = await body(c, tariffCreateSchema);
    const db = c.env.DB;
    const service = await getService(db, input.flat_service_id).catch(() => {
      throw new HttpError(400, "validation_error", { issues: [{ path: "flat_service_id", code: "not_found" }] });
    });
    if (!ZONES_BY_METHOD[service.calc_method].includes(input.zone)) {
      throw new HttpError(400, "validation_error", { issues: [{ path: "zone", code: "zone_not_in_method" }] });
    }
    // A new price is always a new row: history is never overwritten.
    const exists = await db
      .prepare("SELECT 1 FROM tariffs WHERE flat_service_id = ? AND zone = ? AND effective_from = ?")
      .bind(service.id, input.zone, input.effective_from)
      .first();
    if (exists) throw new HttpError(409, "tariff_exists");
    const row = await db
      .prepare("INSERT INTO tariffs (flat_service_id, zone, price_e4, effective_from) VALUES (?, ?, ?, ?) RETURNING id")
      .bind(service.id, input.zone, input.price_e4, input.effective_from)
      .first<{ id: number }>();
    const created = (await getService(db, service.id)).tariffs.find((t) => t.id === row!.id);
    return c.json(created, 201);
  })
  .delete("/:id", async (c) => {
    const id = idParam(c);
    const db = c.env.DB;
    const row = await db.prepare("SELECT flat_service_id FROM tariffs WHERE id = ?").bind(id).first<{ flat_service_id: number }>();
    if (!row) throw notFound();
    const tariff = (await getService(db, row.flat_service_id)).tariffs.find((t) => t.id === id);
    if (!tariff?.deletable) throw new HttpError(409, "tariff_in_use");
    await db.prepare("DELETE FROM tariffs WHERE id = ?").bind(id).run();
    return c.body(null, 204);
  });
