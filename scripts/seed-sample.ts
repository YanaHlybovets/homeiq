// Fills a LOCAL dev server with the two-year sample (for trying the app and screenshots).
// Usage: npm run dev (or wrangler dev) in one terminal, then:
//   node scripts/seed-sample.ts http://localhost:5173
// Refuses anything that isn't localhost, so it can never touch production.
import { seedSample } from "./sample-data.ts";

const base = process.argv[2] ?? "http://localhost:5173";
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) {
  console.error("Only a local dev server is allowed, e.g. http://localhost:5173");
  process.exit(1);
}
const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${base}/api${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
};
const ids = await seedSample(call);
console.log("Sample data added:", ids);
