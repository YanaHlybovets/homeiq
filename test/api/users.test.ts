import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { User } from "../../src/shared/types.ts";
import { call, ok } from "./client.ts";

describe("users", () => {
  it("lists users and lets either one rename the other or change their language", async () => {
    await ok("GET", "/me", undefined, 200); // creates the test user
    await env.DB.prepare("INSERT INTO users (email, display_name) VALUES ('mom@example.com', 'mom')").run();
    const list = await ok<User[]>("GET", "/users", undefined, 200);
    expect(list.map((u) => u.email)).toEqual(["owner@example.com", "mom@example.com"]);
    const mom = list[1]!;
    expect(await ok<User>("PATCH", `/users/${mom.id}`, { display_name: "Мама", locale: "uk" }, 200)).toMatchObject({ display_name: "Мама", locale: "uk", font_scale: 100 });
    expect((await call("PATCH", `/users/${mom.id}`, { font_scale: 150 })).status).toBe(400); // text size is personal: /me only
    expect((await call("PATCH", "/users/999999", { display_name: "X" })).status).toBe(404);
    expect((await call("PATCH", `/users/${mom.id}`, { display_name: " " })).status).toBe(400);
  });
});
