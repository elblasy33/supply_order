import { expect, test, type Page } from "@playwright/test";

// A user who receives and delivers only: the goods move, the papers stay drafts for somebody else to approve.
test.describe.configure({ mode: "serial" });
const MOCK = process.env.E2E_MOCK!;
async function login(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("اسم المستخدم").fill(username);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "دخول" }).click();
  await page.waitForURL((u) => u.pathname !== "/login");
}
const calls = async (method: string) => ((await (await fetch(`${MOCK}/__calls`, { headers: { Authorization: "Bearer test-key" } })).json()) as { method: string; body: Record<string, unknown> }[]).filter((c) => c.method === method);
const pick = async (page: Page, who: string, name: RegExp) => { await page.getByPlaceholder(who).click(); await page.getByRole("option", { name }).click(); };
const APPROVE = /^اعتماد الأوامر والفواتير/;
let doc = "", back = "";

test("every role keeps the approval until it is taken away", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  await page.goto("/settings/roles");
  await page.getByRole("button", { name: /دور جديد/ }).click();
  await expect(page.getByLabel(APPROVE)).not.toBeChecked();
  await page.getByLabel("اسم الدور").fill("استلام وتسليم فقط");
  for (const name of ["عرض الاستلامات المسبقة", "إنشاء وتعديل استلام مسبق (مسودة)", /^اعتماد الاستلام المسبق/, "عرض مرتجعات المبيعات", "تسجيل مرتجع مبيعات (مسودة)", /^اعتماد مرتجع المبيعات/])
    await page.getByLabel(name).check();
  await page.getByRole("button", { name: "إنشاء الدور" }).click();
  await expect(page.getByText("تم حفظ الدور.")).toBeVisible();
  await page.goto("/settings/users");
  await page.getByRole("button", { name: /مستخدم جديد/ }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("الاسم").fill("حامد");
  await dlg.getByLabel("اسم المستخدم").fill("hamed");
  await dlg.getByLabel(/كلمة المرور/).fill("hamed-pass-123");
  await dlg.getByLabel("الدور").selectOption({ label: "استلام وتسليم فقط" });
  await dlg.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تم الحفظ.")).toBeVisible();
});

test("the receiver receives and takes back: everything made with it is a draft", async ({ page }) => {
  await login(page, "hamed", "hamed-pass-123");
  await expect(page.getByRole("link", { name: "بانتظار الاعتماد" })).toHaveCount(0);
  await page.goto("/pending");
  await expect(page).toHaveURL(/forbidden/);
  await page.goto("/pre-receipts/new");
  await pick(page, "ابحث عن مورد…", /مورد الأمل/);
  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "المخزن الرئيسي" });
  await page.getByPlaceholder("ابحث عن صنف بالاسم أو الكود أو الباركود…").fill("شيبس حار");
  await page.getByRole("option", { name: /شيبس حار/ }).click();
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await page.waitForURL(/\/pre-receipts\/\d+$/);
  doc = page.url();
  await page.getByRole("button", { name: "اعتماد" }).click();
  await expect(page.getByText(/ويبقى أمر الشراء وفاتورة المورد مسودة/)).toBeVisible();
  await page.getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText("تحركت البضاعة، والأمر أو الفاتورة ما زالت مسودة في أودو بانتظار الاعتماد.")).toBeVisible();
  await expect(page.getByText("أمر الشراء · مسودة")).toBeVisible();
  await expect(page.getByText("فاتورة · مسودة")).toBeVisible();
  await expect(page.getByText("استلام · منفّذ")).toBeVisible();
  expect((await calls("advance_action")).at(-1)!.body.approve).toBe(false);

  await page.goto("/sales-returns/new");
  await pick(page, "ابحث عن عميل…", /شركة النور/);
  await page.getByRole("button", { name: /INV\/2026\/09101/ }).click();
  await page.getByLabel("الكمية المرتجعة: شيبس حار").fill("1");
  await page.getByRole("button", { name: "منتهية الصلاحية" }).click();
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await page.waitForURL(/\/sales-returns\/\d+$/);
  back = page.url();
  await page.getByRole("button", { name: "اعتماد" }).click();
  await expect(page.getByText(/ويبقى إشعار الخصم مسودة/)).toBeVisible();
  await page.getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText(/حساب الشريك لم يتغير بعد/)).toBeVisible();
  expect((await calls("return_action")).at(-1)!.body.approve).toBe(false);
});

test("the approver sees what waits, and validates as before", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  await page.getByRole("link", { name: "بانتظار الاعتماد" }).first().click();
  await page.waitForURL("/pending");
  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  const receipt = rows.filter({ hasText: "استلام مسبق" });
  await expect(receipt.getByText("تأكيد الأمر")).toBeVisible();
  await expect(receipt.getByRole("link", { name: "ترحيل الفاتورة" })).toBeVisible();
  await expect(rows.filter({ hasText: "مرتجع مبيعات" }).getByRole("link", { name: "ترحيل الإشعار" })).toBeVisible();
  await page.screenshot({ path: "e2e/shots/v10-pending.png", fullPage: true });
  await page.goto(doc);
  await expect(page.getByText(/بانتظار الاعتماد\.$/)).toBeVisible();
  await page.goto(back);
  await expect(page.getByText(/حساب الشريك لم يتغير بعد/)).toBeVisible();
  await page.goto("/pre-receipts/new");
  await pick(page, "ابحث عن مورد…", /مورد الأمل/);
  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "المخزن الرئيسي" });
  await page.getByPlaceholder("ابحث عن صنف بالاسم أو الكود أو الباركود…").fill("شيبس حار");
  await page.getByRole("option", { name: /شيبس حار/ }).click();
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await page.waitForURL(/\/pre-receipts\/\d+$/);
  await page.getByRole("button", { name: "اعتماد" }).click();
  await page.getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText("تم الاعتماد وأُنشئت المستندات في أودو.")).toBeVisible();
  expect((await calls("advance_action")).at(-1)!.body).not.toHaveProperty("approve");
  await page.goto("/pending");
  await expect(rows).toHaveCount(2); // the approved one does not wait
});
