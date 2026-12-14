import type { User } from "../shared/types.ts";

const USER_COLS = "id, email, display_name, locale, font_scale";

/** Finds the user by email, creating the row on their first login. */
export async function getOrCreateUser(db: D1Database, email: string): Promise<User> {
  const existing = await db.prepare(`SELECT ${USER_COLS} FROM users WHERE email = ?`).bind(email).first<User>();
  if (existing) return existing;
  const displayName = email.split("@")[0] || email;
  // INSERT OR IGNORE + SELECT: safe if two first requests arrive at once.
  await db.prepare("INSERT OR IGNORE INTO users (email, display_name) VALUES (?, ?)").bind(email, displayName).run();
  const created = await db.prepare(`SELECT ${USER_COLS} FROM users WHERE email = ?`).bind(email).first<User>();
  if (!created) throw new Error("user insert failed");
  return created;
}
