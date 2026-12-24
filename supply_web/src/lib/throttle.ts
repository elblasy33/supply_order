import "server-only";
import { db } from "./db";

/**
 * Slows down password guessing: after a few wrong tries the same name from the same address waits. The wider
 * limits stop trying many names from one address, or one name from many addresses.
 */
const WINDOW = 15 * 60;
const LIMITS = { pair: 5, ip: 40, user: 50 } as const;
type Scope = keyof typeof LIMITS;

const keysOf = (username: string, ip: string): [Scope, string][] => {
  const name = username.toLowerCase().slice(0, 100);
  return [["pair", `pair:${name}|${ip}`], ["ip", `ip:${ip}`], ["user", `user:${name}`]];
};
const now = () => Math.floor(Date.now() / 1000);

/** Minutes to wait before another try, or 0. */
export function loginWait(username: string, ip: string): number {
  let until = 0;
  for (const [scope, key] of keysOf(username, ip)) {
    const rows = db().prepare("SELECT at FROM login_failures WHERE key = ? AND at > ? ORDER BY at DESC LIMIT ?").all(key, now() - WINDOW, LIMITS[scope]) as { at: number }[];
    if (rows.length >= LIMITS[scope]) until = Math.max(until, rows[rows.length - 1].at + WINDOW);
  }
  return Math.max(0, Math.ceil((until - now()) / 60));
}

export function loginFailed(username: string, ip: string) {
  db().prepare("DELETE FROM login_failures WHERE at <= ?").run(now() - WINDOW);
  const add = db().prepare("INSERT INTO login_failures (key, at) VALUES (?, ?)");
  for (const [, key] of keysOf(username, ip)) add.run(key, now());
}

/** A right password forgets the wrong tries of that name (not those of the address). */
export function loginSucceeded(username: string, ip: string) {
  for (const [scope, key] of keysOf(username, ip)) if (scope !== "ip") db().prepare("DELETE FROM login_failures WHERE key = ?").run(key);
}
