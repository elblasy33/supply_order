import { requireUser } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { PasswordForm } from "./form";

export async function generateMetadata() {
  const t = await getT();
  return { title: t("حسابي") };
}

export default async function AccountPage() {
  const t = await getT();
  const user = await requireUser();
  return (
    <>
      <PageHeader title={t("حسابي")} subtitle={<><b className="text-ink">{user.name}</b> · <span dir="ltr">{user.username}</span> · {t(user.roleName)}</>} />
      <section className="card max-w-md p-5">
        <h2 className="mb-4 font-extrabold">{t("تغيير كلمة المرور")}</h2>
        <PasswordForm />
      </section>
    </>
  );
}
