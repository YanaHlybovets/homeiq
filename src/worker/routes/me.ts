import { Hono } from "hono";
import type { AppEnv } from "../auth.ts";

export const me = new Hono<AppEnv>().get("/", (c) => c.json(c.get("user")));
