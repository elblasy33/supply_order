import Link from "next/link";
import { getT } from "@/lib/i18n/server";

export async function Missing() {
  const t = await getT();
  return (
    <div className="card mx-auto max-w-md p-8 text-center">
      <p className="text-5xl font-black text-brand-500">404</p>
      <h1 className="mt-3 text-xl font-extrabold">{t("لم نجد ما تبحث عنه")}</h1>
      <p className="mt-2 text-sm text-muted">{t("ربما حُذف السجل من أودو أو أن الرابط غير صحيح.")}</p>
      <Link href="/" className="btn-primary mt-6">{t("العودة للرئيسية")}</Link>
    </div>
  );
}
