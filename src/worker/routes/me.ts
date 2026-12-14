import { Hono } from "hono";
import { meUpdateSchema } from "../../shared/schemas.ts";
import type { User } from "../../shared/types.ts";
import type { AppEnv } from "../auth.ts";
import { body, setClause } from "../http.ts";

export const me = new Hono<AppEnv>()
  .get("/", (c) => c.json(c.get("user")))
  .patch("/", async (c) => {
    const patch = await body(c, meUpdateSchema);
    const user = c.get("user");
    const { sql, values } = setClause(patch, ["display_name", "locale", "font_scale"]);
    if (!sql) return c.json(user);
    const row = await c.env.DB.prepare(`UPDATE users SET ${sql} WHERE id = ? RETURNING id, email, display_name, locale, font_scale`)
      .bind(...values, user.id)
      .first<User>();
    return c.json(row);
  });
