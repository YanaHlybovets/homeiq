import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Tests run inside the Workers runtime with a fresh local D1 per test file.
export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        // Never connect to Cloudflare from tests: the AI binding is remote-only,
        // and tests replace the model with aiDeps.run anyway.
        remoteBindings: false,
        miniflare: {
          // Tests never reach the internet.
          outboundService: () => new Response("blocked in tests", { status: 599 }),
          bindings: {
            TEST_MIGRATIONS: migrations,
            ENVIRONMENT: "prod",
            // Tests check the Access login path; public mode has its own test.
            PUBLIC_MODE: "off",
            ACCESS_TEAM_DOMAIN: "test-team.cloudflareaccess.com",
            ACCESS_AUD: "test-aud",
            ALLOWED_EMAILS: "owner@example.com, Mom@Example.com",
          },
        },
      }),
    ],
    test: { include: ["test/**/*.test.ts"], setupFiles: ["./test/apply-migrations.ts"] },
  };
});
