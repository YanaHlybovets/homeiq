import { Hono } from "hono";
import { requireUser, type AppEnv } from "./auth.ts";
import { me } from "./routes/me.ts";

// Only /api/* reaches this Worker (see run_worker_first in wrangler.jsonc);
// everything else is the React app, served as static assets.
const api = new Hono<AppEnv>();
api.use("*", requireUser);
api.route("/me", me);

const app = new Hono<AppEnv>();
app.route("/api", api);
app.notFound((c) => c.json({ error: "not_found" }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "server_error" }, 500);
});

export default app;
