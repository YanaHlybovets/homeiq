// Both users have full access, so either can rename the other or change their language.
// Who can log in at all is decided by Cloudflare Access and ALLOWED_EMAILS, not here.
import { Hono } from "hono";
import { userUpdateSchema } from "../../shared/schemas.ts";
import type { User } from "../../shared/types.ts";
import type { AppEnv } from "../auth.ts";
import { body, idParam, notFound, setClause } from "../http.ts";

const COLS = "id, email, display_name, locale, font_scale";

export const users = new Hono<AppEnv>()
  .get("/", async (c) => {
    const { results } = await c.env.DB.prepare(`SELECT ${COLS} FROM users ORDER BY id`).all<User>();
    return c.json(results);
  })
  .patch("/:id", async (c) => {
    const id = idParam(c);
    const patch = await body(c, userUpdateSchema);
    const { sql, values } = setClause(patch, ["display_name", "locale"]);
    const row = sql
      ? await c.env.DB.prepare(`UPDATE users SET ${sql} WHERE id = ? RETURNING ${COLS}`).bind(...values, id).first<User>()
      : await c.env.DB.prepare(`SELECT ${COLS} FROM users WHERE id = ?`).bind(id).first<User>();
    if (!row) throw notFound();
    return c.json(row);
  });
