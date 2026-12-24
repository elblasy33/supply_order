"use client";

import { useEffect, useTransition } from "react";
import Link from "next/link";
import { RefreshCw, TriangleAlert } from "lucide-react";
import { useT } from "@/lib/i18n/client";

/** An unexpected failure of a screen: say it plainly, offer to try again, give support something to search the log for. */
export function Oops({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useT();
  const [pending, start] = useTransition();
  useEffect(() => { console.error(error); }, [error]);
  const digest = error && typeof error === "object" && "digest" in error ? String(error.digest) : "";
  return (
    <div className="card mx-auto mt-10 max-w-md p-8 text-center" role="alert">
      <TriangleAlert className="mx-auto size-10 text-warn" />
      <h1 className="mt-3 text-xl font-extrabold">{t("تعذّر عرض هذه الشاشة")}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">{t("حدث خطأ غير متوقع. بياناتك المحفوظة في أودو لم تتأثر.")}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button className="btn-primary" disabled={pending} onClick={() => start(() => retry())}><RefreshCw className="size-4" /> {t("إعادة المحاولة")}</button>
        <Link className="btn-secondary" href="/">{t("العودة للرئيسية")}</Link>
      </div>
      {digest && <p className="mt-4 text-xs text-muted">{t("رقم الخطأ للدعم:")} <span className="num">{digest}</span></p>}
    </div>
  );
}
