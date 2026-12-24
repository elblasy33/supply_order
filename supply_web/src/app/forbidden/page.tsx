import Link from "next/link";
import { logout } from "@/app/actions/auth";
import { getCurrentUser } from "@/lib/auth";
import { homeOf } from "@/lib/nav";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("غير مسموح") };
}

export default async function Forbidden() {
  const t = await getT();
  const user = await getCurrentUser();
  const home = user ? homeOf(user.permissions) : "/login";
  return (
    <main className="grid min-h-screen place-items-center p-4">
      <div className="card max-w-md p-8 text-center">
        <p className="text-5xl font-black text-brand-500">403</p>
        <h1 className="mt-3 text-xl font-extrabold">{t("ليست لديك صلاحية لهذه الصفحة")}</h1>
        <p className="mt-2 text-sm text-muted">{t("اطلب من مدير النظام إضافة الصلاحية لدورك.")}</p>
        <div className="mt-6 flex justify-center gap-2">
          {home && <Link href={home} className="btn-primary">{user ? t("العودة للرئيسية") : t("تسجيل الدخول")}</Link>}
          {user && <form action={logout}><button className="btn-secondary">{t("تسجيل الخروج")}</button></form>}
        </div>
      </div>
    </main>
  );
}
