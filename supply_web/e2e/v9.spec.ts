import { expect, test, type Page } from "@playwright/test";

// Sales and purchase returns from the app.
test.describe.configure({ mode: "serial" });
const MOCK = process.env.E2E_MOCK!;
async function login(page: Page, username = "admin", password = "secret-pass-1") {
  await page.goto("/login");
  await page.getByLabel("اسم المستخدم").fill(username);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "دخول" }).click();
  await page.waitForURL((u) => u.pathname !== "/login");
}
const calls = async (method: string) => ((await (await fetch(`${MOCK}/__calls`, { headers: { Authorization: "Bearer test-key" } })).json()) as { method: string; body: Record<string, unknown> }[]).filter((c) => c.method === method);
const pick = async (page: Page, who: string, name: RegExp) => { await page.getByPlaceholder(who).click(); await page.getByRole("option", { name }).click(); };

test("a sales return from an invoice: no more than what is left, damaged goods told apart, cancelled", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "مرتجع المبيعات" }).first().click();
  await page.waitForURL("/sales-returns");
  await page.getByRole("link", { name: "مرتجع مبيعات جديد" }).click();
  await expect(page.getByText("اختر العميل أولاً لتظهر فواتيره.")).toBeVisible();
  await pick(page, "ابحث عن عميل…", /شركة النور/);
  await page.getByLabel("ابحث برقم الفاتورة أو باسم صنف عليها…").fill("ملح");
  await page.getByRole("button", { name: /INV\/2026\/09101/ }).click();
  const qty = page.getByLabel("الكمية المرتجعة: شيبس حار"), save = page.getByRole("button", { name: "حفظ كمسودة" });
  await expect(page.getByLabel("الكمية المرتجعة: شيبس جبنة")).toBeDisabled(); // already returned in full
  await qty.fill("3");
  await expect(page.getByText("أكثر من المتبقي")).toBeVisible();
  await qty.fill("1");
  await expect(save).toBeDisabled(); // no reason yet
  await page.getByRole("button", { name: "منتهية الصلاحية" }).click();
  await expect(page.getByLabel("السعر")).toHaveCount(0); // the invoice's price, not to be typed
  // a single piece scanned: the row now counts in pieces
  await page.getByLabel("مسح باركود صنف").fill("6221000000010");
  await page.getByLabel("مسح باركود صنف").press("Enter");
  await expect(qty).toHaveValue("13");
  await page.getByLabel("مسح باركود صنف").fill("6221000000034");
  await page.getByLabel("مسح باركود صنف").press("Enter");
  await expect(page.getByText(/هذا الصنف ليس على الفاتورة/).first()).toBeVisible();
  await page.getByLabel("الكمية المرتجعة: ملح 1 كجم").fill("4");
  await page.screenshot({ path: "e2e/shots/v50-sales-return-form.png", fullPage: true });
  await save.click();
  await page.waitForURL(/\/sales-returns\/\d+$/);
  expect((await calls("return_save")).at(-1)!.body).toMatchObject({ kind: "sale", values: { invoice_id: 9101, reason: "منتهية الصلاحية" }, lines: [{ invoice_line_id: 91011, quantity: 13, uom_id: 1 }, { invoice_line_id: 91012, quantity: 4 }] });
  await expect(page.getByText("150.00").first()).toBeVisible();

  await page.getByRole("button", { name: "تعديل" }).click(); // the whole invoice is there, not only what was chosen
  await expect(page.getByLabel("الكمية المرتجعة: شيبس جبنة")).toBeVisible();
  await page.getByLabel("الكمية المرتجعة: ملح 1 كجم").fill("");
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await expect(page.getByText("130.00").first()).toBeVisible();

  await page.getByRole("button", { name: "اعتماد" }).click();
  const dialog = page.getByRole("dialog"), damaged = dialog.getByLabel("عدد التالف: شيبس حار");
  await damaged.fill("14");
  await expect(dialog.getByRole("button", { name: "نعم، تابع" })).toBeDisabled();
  await dialog.getByRole("button", { name: "تالف", exact: true }).click();
  await expect(damaged).toHaveValue("13");
  await damaged.fill("5");
  await page.screenshot({ path: "e2e/shots/v50-sales-return-validate.png", fullPage: true });
  await dialog.getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText("تم الاعتماد: تحرّك المخزن وعُدّل الحساب.")).toBeVisible();
  expect(Object.values((await calls("return_action")).at(-1)!.body.damaged as object)).toEqual([5]);
  await expect(page.getByText("إشعار خصم · مُرحّلة")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "منها تالف" })).toBeVisible();
  await expect(page.getByRole("button", { name: "تعديل" })).toHaveCount(0);
  await page.screenshot({ path: "e2e/shots/v50-sales-return.png", fullPage: true });
  const id = page.url().split("/").pop();
  const file = await page.request.get(`/api/print/goods_return/pdf/${id}?side=sale`), preview = await page.request.get(`/api/print/goods_return/html/${id}?side=sale`);
  expect(file.headers()["content-disposition"]).toMatch(/^attachment/);
  // the preview is the same PDF, opened in the browser
  expect(preview.headers()["content-type"]).toBe("application/pdf");
  expect(preview.headers()["content-disposition"]).toMatch(/^inline/);
  expect(await preview.text()).toBe(await file.text());
  expect(await (await page.request.get(`/api/print/goods_return/html/${id}?side=sale`)).text()).toContain("goods_return #");
  expect((await page.request.get(`/api/print/goods_return/pdf/${id}?side=purchase`)).status()).toBe(404);

  // what is left on the invoice went down: 24 - 13
  await page.goto("/sales-returns/new?invoice=9101");
  await page.getByRole("button", { name: "إرجاع كل المتبقي" }).click();
  await expect(page.getByLabel("الكمية المرتجعة: شيبس حار")).toHaveValue("11"); // pieces: 11 of a carton of 12
  await page.goto(`/sales-returns/${id}`);
  await page.getByRole("button", { name: "إلغاء المرتجع" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText("إشعار خصم · ملغي")).toBeVisible();
  await expect(page.getByRole("button", { name: "إلغاء المرتجع" })).toHaveCount(0);
});

test("a purchase return without an invoice, an Odoo refusal is explained, draft deleted", async ({ page }) => {
  await login(page);
  await page.goto("/purchase-returns/new");
  await pick(page, "ابحث عن مورد…", /مورد الأمل/);
  await page.getByRole("button", { name: "من غير فاتورة" }).click();
  await page.getByLabel("المخزن الذي تخرج منه البضاعة").selectOption({ label: "المخزن الرئيسي" });
  await page.getByLabel("سبب المرتجع").fill("كراتين مفتوحة");
  await page.getByLabel("مسح باركود صنف").fill("16221000000010"); // the carton's barcode
  await page.getByLabel("مسح باركود صنف").press("Enter");
  await expect(page.getByLabel("السعر")).toHaveValue("72"); // the cost of a carton
  await expect(page.getByLabel(/منها تالف/)).toHaveCount(0);
  await page.getByLabel("الكمية المرتجعة: شيبس حار").fill("50");
  await expect(page.getByText("المتاح في المخزن")).toBeVisible();
  await page.screenshot({ path: "e2e/shots/v50-purchase-return-form.png", fullPage: true });
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await page.waitForURL(/\/purchase-returns\/\d+$/);
  await page.getByRole("button", { name: "اعتماد" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText("المتاح في المخزن الرئيسي هو 120 وحدة فقط.")).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: /مردودات مشتريات تنتظر الاعتماد/ }).click();
  await page.getByRole("link", { name: /PR\/2026/ }).click();
  await page.getByRole("button", { name: "حذف المسودة" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "نعم، تابع" }).click();
  await page.waitForURL("/purchase-returns");
  await expect(page.getByText("لا توجد مستندات مطابقة")).toBeVisible();
});

test("an old lot without an invoice needs its number", async ({ page }) => {
  await login(page);
  await page.goto("/sales-returns/new");
  await pick(page, "ابحث عن عميل…", /شركة النور/);
  await page.getByRole("button", { name: "من غير فاتورة" }).click();
  await page.getByLabel("المخزن الذي تدخله البضاعة").selectOption({ label: "المخزن الرئيسي" });
  await page.getByRole("button", { name: "لم تُبع" }).click();
  await page.getByPlaceholder("ابحث عن صنف بالاسم أو الكود أو الباركود…").fill("عصير");
  await page.getByRole("option", { name: /عصير/ }).click();
  const save = page.getByRole("button", { name: "حفظ كمسودة" });
  await expect(save).toBeDisabled();
  await page.getByLabel("رقم التشغيلة: عصير برتقال 1 لتر").fill("OLD-7");
  await save.click();
  await page.waitForURL(/\/sales-returns\/\d+$/);
  await expect(page.getByText("OLD-7")).toBeVisible();
});

test("the storekeeper records without prices and cannot validate", async ({ page }) => {
  await login(page);
  await page.goto("/settings/roles");
  await page.getByRole("button", { name: /دور جديد/ }).click();
  await page.getByLabel("اسم الدور").fill("مستلم مرتجعات");
  for (const p of ["عرض مرتجعات المبيعات", "تسجيل مرتجع مبيعات (مسودة)"]) await page.getByLabel(p, { exact: true }).check();
  await page.getByRole("button", { name: "إنشاء الدور" }).click();
  await expect(page.getByText("تم حفظ الدور.")).toBeVisible();
  await page.goto("/settings/users");
  await page.getByRole("button", { name: /مستخدم جديد/ }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("الاسم").fill("أمين المرتجعات");
  await dlg.getByLabel("اسم المستخدم").fill("returner");
  await dlg.getByLabel(/كلمة المرور/).fill("return-pass-1");
  await dlg.getByLabel("الدور").selectOption({ label: "مستلم مرتجعات" });
  await dlg.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تم الحفظ.")).toBeVisible();
  await page.context().clearCookies();
  await login(page, "returner", "return-pass-1");
  await page.goto("/sales-returns/new?invoice=9101");
  await expect(page.getByLabel("المخزن الذي تدخله البضاعة")).toHaveValue("1");
  await page.getByLabel("الكمية المرتجعة: شيبس حار").fill("1");
  await page.getByRole("button", { name: "بضاعة تالفة" }).click();
  await expect(page.getByRole("columnheader", { name: "السعر" })).toHaveCount(0);
  expect(await page.content()).not.toMatch(/price_unit\\?":[1-9]/);
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await page.waitForURL(/\/sales-returns\/\d+$/);
  await expect(page.getByText("المرتجع مسودة وينتظر اعتماد المدير أو المحاسب.")).toBeVisible();
  await expect(page.getByRole("button", { name: "اعتماد" })).toHaveCount(0);
  const html = await (await page.request.get(page.url())).text();
  expect(html).toContain("prices_hidden");
  expect(html).not.toMatch(/(amount_total|price_unit)\\?":[1-9]/);
  const id = page.url().split("/").pop();
  expect(await (await page.request.get(`/api/print/goods_return/html/${id}?side=sale`)).text()).toContain("goods_return_plain #");
  await page.screenshot({ path: "e2e/shots/v50-storekeeper.png", fullPage: true });
});

test("a role without the permission neither sees nor opens them", async ({ page }) => {
  await login(page, "sara", "sara-pass-123");
  await expect(page.getByRole("link", { name: "مرتجع المبيعات" })).toHaveCount(0);
  await page.goto("/sales-returns");
  await page.waitForURL(/forbidden/);
  expect((await page.request.get("/api/print/goods_return/html/1?side=sale")).status()).toBe(403);
});
