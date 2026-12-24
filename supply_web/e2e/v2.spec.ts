import { expect, test, type Page } from "@playwright/test";

// Runs after app.spec.ts (which creates the administrator and the "مشاهد فقط" user sara).
test.describe.configure({ mode: "serial" });

async function login(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("اسم المستخدم").fill(username);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "دخول" }).click();
  await page.waitForURL("/");
}

test("search opens on focus, finds names in either language, units scale the price, orders default to no taxes", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  await page.goto("/orders/new");
  // the list opens as soon as the field is focused, without typing
  await page.getByPlaceholder("ابحث عن عميل…").click();
  await expect(page.getByRole("option", { name: /شركة النور/ })).toBeVisible();
  await page.getByRole("option", { name: /شركة النور/ }).click();

  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "المخزن الرئيسي" });
  const product = page.getByPlaceholder("ابحث عن صنف بالاسم أو الكود أو الباركود…");
  await product.fill("Hot Chips"); // English name of an item shown in Arabic
  await page.getByRole("option", { name: /شيبس حار/ }).click();
  await product.fill("ملح"); // Arabic search
  await page.getByRole("option", { name: /ملح/ }).click();

  const rows = page.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  const first = rows.first();
  await expect(first.getByLabel("السعر")).toHaveValue("10");
  await first.getByLabel("الوحدة").selectOption({ label: "كرتونة 12 (12)" });
  await expect(first.getByLabel("السعر")).toHaveValue("120");
  await page.screenshot({ path: "e2e/shots/v2-new-order-units.png" });

  await expect(page.getByRole("switch", { name: "الأمر بدون ضرائب" })).toHaveAttribute("aria-checked", "false");
  await page.getByRole("button", { name: /إنشاء الأمر/ }).click();
  await page.waitForURL(/\/orders\/\d+$/);
  await expect(page.getByText("كرتونة 12").first()).toBeVisible();

  // switch to "with taxes": the tax appears in the totals
  await page.getByRole("switch", { name: "الأمر بدون ضرائب" }).click();
  await expect(page.getByText("أصبح الأمر بضرائب.")).toBeVisible();
  await expect(page.getByRole("switch", { name: "الأمر بضرائب" })).toHaveAttribute("aria-checked", "true");

  // more info: cost and previous purchase prices
  await page.getByRole("button", { name: "مزيد من المعلومات" }).first().click();
  const info = page.getByRole("dialog");
  await expect(info.getByText("أسعار الشراء السابقة")).toBeVisible();
  await expect(info.getByText("P00009")).toBeVisible();
  await page.screenshot({ path: "e2e/shots/14-insight.png", fullPage: true });
  await info.getByRole("button", { name: "إغلاق" }).click();
});

test("return from the order, then a credit note", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  await page.goto("/orders/101");
  // deliver 10 through the warehouse, then invoice it
  await page.getByRole("button", { name: /تجهيز التسليم/ }).click();
  await page.waitForURL(/\/warehouse\/\d+$/);
  await page.getByRole("button", { name: "تعبئة كل المطلوب" }).click();
  await page.getByRole("button", { name: /تأكيد/ }).first().click();
  const dlg = page.getByRole("dialog");
  if (await dlg.isVisible().catch(() => false)) await dlg.getByRole("button").filter({ hasText: /تأكيد|متابعة|تابع/ }).first().click();
  await expect(page.getByText("تم التنفيذ.")).toBeVisible();
  await page.goto("/orders/101");
  await page.getByRole("button", { name: "إنشاء فاتورة من الفعلي" }).click();
  await expect(page.getByText("تم إنشاء الفاتورة من الكميات الفعلية.")).toBeVisible();

  await page.getByRole("button", { name: "مرتجع" }).click();
  const ret = page.getByRole("dialog");
  await ret.getByLabel(/الكمية المرتجعة/).first().fill("5");
  await page.screenshot({ path: "e2e/shots/v2-return.png" });
  await ret.getByRole("button", { name: "تنفيذ المرتجع" }).click();
  await expect(page.getByText("تم المرتجع وأُعيدت الكميات للمخزن.")).toBeVisible();
  await page.getByRole("button", { name: "إشعار دائن للمرتجع" }).click();
  await expect(page.getByText("تم إنشاء الإشعار الدائن للكميات المرتجعة.")).toBeVisible();
});

test("invoices are readable without editing", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  await page.goto("/invoices");
  await page.getByRole("link", { name: /INV\/2026/ }).first().click();
  await expect(page.getByRole("heading", { name: /INV\/2026/ })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "الضرائب" })).toBeVisible();
  await expect(page.getByRole("button", { name: /حذف|تعديل|ترحيل/ })).toHaveCount(0);
  await page.screenshot({ path: "e2e/shots/v2-invoice.png" });
});

test("transfer between warehouses", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  await page.goto("/warehouse");
  await page.locator("a.btn-primary", { hasText: "تحويل بين المخازن" }).click();
  await expect(page.getByLabel("من مخزن")).toHaveValue("0"); // nothing chosen in advance
  await page.getByLabel("من مخزن").selectOption("1");
  await page.getByLabel("إلى مخزن").selectOption("2");
  await page.getByPlaceholder("ابحث عن صنف بالاسم أو الكود أو الباركود…").click();
  await page.getByRole("option", { name: /شيبس جبنة/ }).click();
  await page.getByLabel("الكمية").fill("7");
  await page.screenshot({ path: "e2e/shots/v2-transfer.png" });
  await page.getByRole("button", { name: "إنشاء إذن التحويل" }).click();
  await page.waitForURL(/\/warehouse\/\d+$/);
  await expect(page.getByText(/من المخزن الرئيسي إلى فرع الإسكندرية/)).toBeVisible();
});

test("workflow settings: invoice options follow automatic delivery", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  await page.goto("/settings/workflow");
  const invoice = page.getByRole("switch", { name: "إنشاء الفاتورة تلقائياً" });
  await expect(invoice).toBeDisabled();
  await page.getByRole("switch", { name: "تسليم تلقائي لأوامر العملاء" }).click();
  await expect(invoice).toBeEnabled();
  await invoice.click();
  await page.screenshot({ path: "e2e/shots/v2-workflow.png" });
  await page.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تم حفظ إعدادات سير العمل.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("switch", { name: "إنشاء الفاتورة تلقائياً" })).toHaveAttribute("aria-checked", "true");
});

test("a user without the sale-price permission never receives sale prices", async ({ page }) => {
  await login(page, "sara", "sara-pass-123");
  await page.goto("/orders/101");
  await expect(page.getByText("الأسعار مخفية حسب صلاحياتك.")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "السعر" })).toHaveCount(0);
  const html = await page.content();
  expect(html).not.toContain("400.00"); // 40 × 10 of the seeded line
  await expect(page.getByRole("button", { name: "مزيد من المعلومات" })).toHaveCount(0);
});

test("sales orders run by Odoo's rules; the search list closes after a pick", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  await page.goto("/sales/new");
  await page.getByPlaceholder("ابحث عن عميل…").click();
  await page.getByRole("option", { name: /شركة النور/ }).click();
  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "المخزن الرئيسي" });
  const product = page.getByPlaceholder("ابحث عن صنف بالاسم أو الكود أو الباركود…");
  await product.click();
  await page.getByRole("option", { name: /شيبس حار/ }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0); // closes after picking with the mouse
  await product.click(); // and opens again on a new click
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.getByRole("option", { name: /ملح/ }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  // a lot number scanned in the new form adds its item with that lot
  const code = page.getByLabel("مسح باركود صنف أو رقم تشغيلة");
  await code.fill("LOT-A1");
  await code.press("Enter");
  await expect(page.getByText("LOT-A1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "إنشاء عرض السعر" }).click();
  await page.waitForURL(/\/sales\/\d+$/);
  // scanning on the quotation: a barcode raises the quantity
  const scan = page.locator("#tscan");
  await scan.fill("6221000000010");
  await scan.press("Enter");
  await expect(page.getByText(/زادت الكمية/)).toBeVisible();
  await expect(page.getByText("عرض سعر").first()).toBeVisible();
  await page.getByRole("button", { name: "تأكيد الأمر" }).click();
  await page.getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText("تم تأكيد الأمر.")).toBeVisible();
  await expect(page.getByText(/WH\/OUT\//)).toBeVisible();
  await page.screenshot({ path: "e2e/shots/v2-sales-order.png" });
  await page.goto("/sales");
  await expect(page.getByRole("link", { name: /^S\d+/ }).first()).toBeVisible();
});
