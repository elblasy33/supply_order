"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, audit, type UserRow } from "@/lib/db";
import { endSessions, getCurrentUser, hasUsers, startSession } from "@/lib/auth";
import { hashPassword, verifyPassword } from "@/lib/password";
import { loginFailed, loginSucceeded, loginWait } from "@/lib/throttle";
import { destroySession } from "@/lib/session";

export type FormState = { error?: string } | undefined;

// A pre-computed hash so a wrong username costs the same time as a wrong password.
const DUMMY = "scrypt$00000000000000000000000000000000$" + "00".repeat(64);

/** The last address in the list is the one our own proxy saw; the ones before it are whatever the client claimed. */
async function clientIp() {
  return ((await headers()).get("x-forwarded-for") ?? "").split(",").at(-1)!.trim() || "local";
}

export async function login(_prev: FormState, form: FormData): Promise<FormState> {
  const username = String(form.get("username") ?? "").trim();
  const password = String(form.get("password") ?? "");
  if (!username || !password) return { error: "أدخل اسم المستخدم وكلمة المرور." };
  const ip = await clientIp();
  const wait = loginWait(username, ip);
  if (wait > 0) return { error: `محاولات كثيرة خاطئة. حاول بعد ${wait} دقيقة.` };
  const user = db().prepare("SELECT * FROM users WHERE username = ? AND active = 1").get(username) as UserRow | undefined;
  const ok = await verifyPassword(password, user?.password_hash ?? DUMMY);
  if (!user || !ok) {
    loginFailed(username, ip);
    audit(null, "login.failed", { username, ip });
    return { error: "اسم المستخدم أو كلمة المرور غير صحيحة." };
  }
  loginSucceeded(username, ip);
  await startSession(user.id);
  audit(user.id, "login");
  redirect("/");
}

const setup = z.object({
  name: z.string().trim().min(2, "اكتب الاسم."),
  username: z.string().trim().min(3, "اسم المستخدم 3 أحرف على الأقل.").regex(/^[\w.@-]+$/, "اسم المستخدم: حروف إنجليزية وأرقام ونقطة وشرطة فقط."),
  password: z.string().min(8, "كلمة المرور 8 أحرف على الأقل."),
});

/** First run only: creates the administrator. */
export async function createFirstAdmin(_prev: FormState, form: FormData): Promise<FormState> {
  if (hasUsers()) redirect("/login");
  const parsed = setup.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const role = db().prepare("SELECT id FROM roles ORDER BY id LIMIT 1").get() as { id: number };
  const info = db()
    .prepare("INSERT INTO users (username, name, password_hash, role_id) VALUES (?, ?, ?, ?)")
    .run(parsed.data.username, parsed.data.name, await hashPassword(parsed.data.password), role.id);
  await startSession(Number(info.lastInsertRowid));
  audit(Number(info.lastInsertRowid), "setup.admin");
  redirect("/");
}

export type PasswordState = { error?: string; done?: boolean } | undefined;

/** The signed-in user's own password: every other device is signed out, this one stays. */
export async function changePassword(_prev: PasswordState, form: FormData): Promise<PasswordState> {
  const user = await getCurrentUser();
  if (!user) return { error: "انتهت الجلسة، سجّل الدخول من جديد." };
  const current = String(form.get("current") ?? ""), next = String(form.get("password") ?? ""), again = String(form.get("again") ?? "");
  if (next.length < 8) return { error: "كلمة المرور 8 أحرف على الأقل." };
  if (next !== again) return { error: "كلمتا المرور غير متطابقتين." };
  const ip = await clientIp();
  const wait = loginWait(user.username, ip);
  if (wait > 0) return { error: `محاولات كثيرة خاطئة. حاول بعد ${wait} دقيقة.` };
  const row = db().prepare("SELECT password_hash FROM users WHERE id = ?").get(user.id) as { password_hash: string };
  if (!(await verifyPassword(current, row.password_hash))) {
    loginFailed(user.username, ip);
    audit(user.id, "password.failed");
    return { error: "كلمة المرور الحالية غير صحيحة." };
  }
  loginSucceeded(user.username, ip);
  db().prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(await hashPassword(next), user.id);
  endSessions(user.id);
  await startSession(user.id);
  audit(user.id, "password.change");
  return { done: true };
}

export async function logout() {
  await destroySession();
  redirect("/login");
}
