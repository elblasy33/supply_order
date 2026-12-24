import { expect, test } from "@playwright/test";

/** For a group of specs that runs without app.spec.ts: the administrator and the "مشاهد فقط" user it creates. */
test("seed users", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("الاسم").fill("مدير النظام");
  await page.getByLabel("اسم المستخدم").fill("admin");
  await page.getByLabel(/كلمة المرور/).fill("secret-pass-1");
  await page.getByRole("button", { name: /إنشاء الحساب/ }).click();
  await expect(page).toHaveURL("/");
  await page.goto("/settings/roles");
  await page.getByRole("button", { name: /دور جديد/ }).click();
  await page.getByLabel("اسم الدور").fill("مشاهد فقط");
  await page.getByLabel("عرض أوامر التوريد").check();
  await page.getByRole("button", { name: "إنشاء الدور" }).click();
  await expect(page.getByText("تم حفظ الدور.")).toBeVisible();
  await page.goto("/settings/users");
  await page.getByRole("button", { name: /مستخدم جديد/ }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("الاسم").fill("سارة");
  await dlg.getByLabel("اسم المستخدم").fill("sara");
  await dlg.getByLabel(/كلمة المرور/).fill("sara-pass-123");
  await dlg.getByLabel("الدور").selectOption({ label: "مشاهد فقط" });
  await dlg.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تم الحفظ.")).toBeVisible();
});
