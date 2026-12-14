import { Hono } from "hono";
import { flatCreateSchema, flatUpdateSchema } from "../../shared/schemas.ts";
import type { AppEnv } from "../auth.ts";
import { body, idParam, setClause } from "../http.ts";
import { getFlat, loadServices, toFlat } from "../repo.ts";

const COLUMNS = ["name", "address", "notes", "sort_order", "archived"] as const;

export const flats = new Hono<AppEnv>()
  .get("/", async (c) => {
    const all = c.req.query("include_archived") === "1";
    const { results } = await c.env.DB.prepare(
      `SELECT id, name, address, notes, sort_order, archived FROM flats ${all ? "" : "WHERE archived = 0"} ORDER BY sort_order, id`,
    ).all<Record<string, unknown>>();
    return c.json(results.map(toFlat));
  })
  .get("/:id", async (c) => c.json(await getFlat(c.env.DB, idParam(c))))
  .get("/:id/services", async (c) => {
    const id = idParam(c);
    await getFlat(c.env.DB, id); // 404 for an unknown flat
    return c.json(await loadServices(c.env.DB, { flatId: id }));
  })
  .post("/", async (c) => {
    const input = await body(c, flatCreateSchema);
    const sortOrder =
      input.sort_order ??
      ((await c.env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) + 10 AS n FROM flats").first<{ n: number }>())?.n ?? 0);
    const row = await c.env.DB.prepare(
      "INSERT INTO flats (name, address, notes, sort_order) VALUES (?, ?, ?, ?) RETURNING id, name, address, notes, sort_order, archived",
    )
      .bind(input.name, input.address, input.notes, sortOrder)
      .first<Record<string, unknown>>();
    return c.json(toFlat(row!), 201);
  })
  .patch("/:id", async (c) => {
    const id = idParam(c);
    const patch = await body(c, flatUpdateSchema);
    await getFlat(c.env.DB, id);
    const { sql, values } = setClause(patch, COLUMNS);
    if (sql) await c.env.DB.prepare(`UPDATE flats SET ${sql} WHERE id = ?`).bind(...values, id).run();
    return c.json(await getFlat(c.env.DB, id));
  });
