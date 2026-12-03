import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The Cloudflare plugin runs the Worker (src/worker) inside workerd during
// `npm run dev`, so the API and the React app share one origin, as in production.
export default defineConfig({
  plugins: [react(), cloudflare()],
});
