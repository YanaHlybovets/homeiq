// Secrets and dev-only settings: not in wrangler.jsonc, so `wrangler types`
// doesn't know them. Production sets them with `wrangler secret put`.
declare namespace Cloudflare {
  interface Env {
    /** e.g. "yourteam.cloudflareaccess.com" */
    ACCESS_TEAM_DOMAIN?: string;
    /** Audience (AUD) tag of the Cloudflare Access application. */
    ACCESS_AUD?: string;
    /** Comma-separated emails allowed to use the app. */
    ALLOWED_EMAILS?: string;
    /** Local dev only: used when ENVIRONMENT is "dev". */
    DEV_USER_EMAIL?: string;
  }
}
