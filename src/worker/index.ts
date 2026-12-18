import { Hono } from "hono";
import { requireUser, type AppEnv } from "./auth.ts";
import { HttpError } from "./http.ts";
import { ai } from "./routes/ai.ts";
import { backup } from "./routes/backup.ts";
import { billKinds } from "./routes/billKinds.ts";
import { entries } from "./routes/entries.ts";
import { flats } from "./routes/flats.ts";
import { me } from "./routes/me.ts";
import { meters } from "./routes/meters.ts";
import { services } from "./routes/services.ts";
import { stats } from "./routes/stats.ts";
import { tariffs } from "./routes/tariffs.ts";
import { users } from "./routes/users.ts";

// Only /api/* reaches this Worker (see run_worker_first in wrangler.jsonc);
// everything else is the React app, served as static assets.
const api = new Hono<AppEnv>();
api.use("*", requireUser);
api.route("/me", me);
api.route("/bill-kinds", billKinds);
api.route("/flats", flats);
api.route("/services", services);
api.route("/meters", meters);
api.route("/tariffs", tariffs);
api.route("/entries", entries);
api.route("/stats", stats);
api.route("/users", users);
api.route("/ai", ai);
api.route("/", backup); // GET /api/export.zip, POST /api/import

const app = new Hono<AppEnv>();
app.route("/api", api);
app.notFound((c) => c.json({ error: "not_found" }, 404));
app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.code, ...err.extra }, err.status);
  console.error(err);
  return c.json({ error: "server_error" }, 500);
});

export default app;
