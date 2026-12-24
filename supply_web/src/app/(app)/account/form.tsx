"use client";

import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { changePassword } from "@/app/actions/auth";
import { Field } from "@/components/ui";
import { useT } from "@/lib/i18n/client";

export function PasswordForm() {
  const t = useT();
  const [state, action, pending] = useActionState(changePassword, undefined);
  const input = (name: string, label: string, autoComplete: string) => (
    <Field label={label}><input name={name} type="password" dir="ltr" className="input" required minLength={name === "current" ? undefined : 8} autoComplete={autoComplete} /></Field>
  );
  return (
    <form action={action} className="space-y-4">
      {input("current", t("كلمة المرور الحالية"), "current-password")}
      {input("password", t("كلمة المرور الجديدة (8 أحرف على الأقل)"), "new-password")}
      {input("again", t("أعد كتابة الجديدة"), "new-password")}
      {state?.error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{t(state.error)}</p>}
      {state?.done && <p role="status" className="rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">{t("تغيّرت كلمة المرور، وسُجّل خروجك من الأجهزة الأخرى.")}</p>}
      <button className="btn-primary" disabled={pending}>{pending && <Loader2 className="size-4 animate-spin" />} {t("تغيير كلمة المرور")}</button>
    </form>
  );
}
