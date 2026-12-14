import { Hono } from "hono";
import { billKindCreateSchema, billKindUpdateSchema, unitProblem } from "../../shared/schemas.ts";
import type { AppEnv } from "../auth.ts";
import { body, HttpError, idParam, setClause } from "../http.ts";
import { getBillKind, toBillKind } from "../repo.ts";

const COLUMNS = ["name_uk", "name_en", "default_calc_method", "default_unit", "icon", "sort_order", "archived"] as const;

export const billKinds = new Hono<AppEnv>()
  .get("/", async (c) => {
    const all = c.req.query("include_archived") === "1";
    const { results } = await c.env.DB.prepare(
      `SELECT * FROM bill_kinds ${all ? "" : "WHERE archived = 0"} ORDER BY sort_order, id`,
    ).all<Record<string, unknown>>();
    return c.json(results.map(toBillKind));
  })
  .post("/", async (c) => {
    const input = await body(c, billKindCreateSchema);
    const exists = await c.env.DB.prepare("SELECT 1 FROM bill_kinds WHERE code = ?").bind(input.code).first();
    if (exists) throw new HttpError(409, "code_exists");
    const sortOrder =
      input.sort_order ??
      ((await c.env.DB.prepare("SELECT COALESCE(MAX(sort_order), 0) + 10 AS n FROM bill_kinds").first<{ n: number }>())?.n ?? 0);
    const row = await c.env.DB.prepare(
      `INSERT INTO bill_kinds (code, name_uk, name_en, default_calc_method, default_unit, icon, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    )
      .bind(input.code, input.name_uk, input.name_en, input.default_calc_method, input.default_unit, input.icon, sortOrder)
      .first<Record<string, unknown>>();
    return c.json(toBillKind(row!), 201);
  })
  .patch("/:id", async (c) => {
    const id = idParam(c);
    const patch = await body(c, billKindUpdateSchema);
    const current = await getBillKind(c.env.DB, id);
    const method = patch.default_calc_method ?? current.default_calc_method;
    const unit = patch.default_unit !== undefined ? patch.default_unit : method === "manual_amount" ? null : current.default_unit;
    const problem = unitProblem(method, unit);
    if (problem) throw new HttpError(400, "validation_error", { issues: [{ path: "default_unit", code: problem }] });
    const { sql, values } = setClause({ ...patch, default_unit: unit }, COLUMNS);
    await c.env.DB.prepare(`UPDATE bill_kinds SET ${sql} WHERE id = ?`).bind(...values, id).run();
    return c.json(await getBillKind(c.env.DB, id));
  });
