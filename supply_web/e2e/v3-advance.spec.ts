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
async function addItem(page: Page, name: string) {
  await page.getByPlaceholder("ابحث عن صنف بالاسم أو الكود أو الباركود…").fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).click();
}

test("pre-delivery: draft, edit, validate with payment, cancel", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  await page.getByRole("link", { name: "التسليم المسبق" }).first().click();
  await page.waitForURL("/pre-deliveries");
  await page.getByRole("link", { name: "تسليم مسبق جديد" }).click();
  await page.getByPlaceholder("ابحث عن عميل…").click();
  await page.getByRole("option", { name: /شركة النور/ }).click();
  await addItem(page, "شيبس حار");
  const save = page.getByRole("button", { name: "حفظ كمسودة" });
  await expect(save).toBeDisabled(); // two warehouses: one must be chosen
  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "المخزن الرئيسي" });
  await page.getByLabel("الوحدة").selectOption({ label: "كرتونة 12 (12)" });
  await expect(page.getByLabel("السعر")).toHaveValue("120");
  await page.getByRole("switch", { name: "آجل" }).click();
  await expect(save).toBeDisabled(); // paying now needs a treasury
  await page.getByLabel("الخزينة / البنك").selectOption({ label: "الخزينة الرئيسية" });
  await page.screenshot({ path: "e2e/shots/v3-pre-delivery-form.png", fullPage: true });
  await save.click();
  await page.waitForURL(/\/pre-deliveries\/\d+$/);
  await expect(page.getByText("تُنشأ كلها عند الاعتماد.")).toBeVisible();

  await page.getByRole("button", { name: "تعديل" }).click();
  await page.getByLabel("الكمية").fill("2");
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await expect(page.getByText("240.00").first()).toBeVisible();

  await page.getByRole("button", { name: "اعتماد" }).click();
  await page.getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText("تم الاعتماد وأُنشئت المستندات في أودو.")).toBeVisible();
  await expect(page.getByText("أمر البيع · مؤكد")).toBeVisible();
  await expect(page.getByText("مطابق", { exact: true })).toHaveCount(5);
  await expect(page.getByRole("button", { name: "تعديل" })).toHaveCount(0);
  await page.screenshot({ path: "e2e/shots/v3-pre-delivery-validated.png", fullPage: true });

  await page.getByRole("button", { name: "إلغاء وعكس المستندات" }).click();
  await page.getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText("أمر البيع · ملغي")).toBeVisible();
});

test("pre-receipt: created, shown in the list, an Odoo refusal is explained, draft deleted", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  await page.goto("/pre-receipts/new");
  await page.getByPlaceholder("ابحث عن مورد…").click();
  await page.getByRole("option", { name: /مورد الأمل/ }).click();
  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "فرع الإسكندرية" });
  await page.getByLabel("مسح باركود صنف").fill("6221000000041");
  await page.getByLabel("مسح باركود صنف").press("Enter");
  await expect(page.getByLabel("السعر")).toHaveValue("3"); // the cost, on a purchase
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await page.waitForURL(/\/pre-receipts\/\d+$/);
  await page.goto("/pre-receipts?state=draft");
  await page.getByRole("link", { name: /PRC\/2026/ }).first().click();
  await page.getByRole("button", { name: "حذف المسودة" }).click();
  await page.getByRole("button", { name: "نعم، تابع" }).click();
  await page.waitForURL("/pre-receipts");
  await expect(page.getByText("لا توجد مستندات مطابقة")).toBeVisible();

  await page.goto("/pre-deliveries/new");
  await page.getByPlaceholder("ابحث عن عميل…").click();
  await page.getByRole("option", { name: /شركة النور/ }).click();
  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "المخزن الرئيسي" });
  await addItem(page, "شيبس جبنة");
  await page.getByLabel("الكمية").fill("900");
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await page.waitForURL(/\/pre-deliveries\/\d+$/);
  await page.getByRole("button", { name: "اعتماد" }).click();
  await page.getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText("الرصيد غير كافٍ في المخزن.")).toBeVisible();
});

/** A role made by the administrator, and its only user. */
async function person(page: Page, role: string, perms: string[], username: string) {
  await page.goto("/settings/roles");
  await page.getByRole("button", { name: /دور جديد/ }).click();
  await page.getByLabel("اسم الدور").fill(role);
  for (const p of perms) await page.getByLabel(p, { exact: true }).check();
  await page.getByRole("button", { name: "إنشاء الدور" }).click();
  await expect(page.getByText("تم حفظ الدور.")).toBeVisible();
  await page.goto("/settings/users");
  await page.getByRole("button", { name: /مستخدم جديد/ }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("الاسم").fill(role);
  await dlg.getByLabel("اسم المستخدم").fill(username);
  await dlg.getByLabel(/كلمة المرور/).fill("deliver-pass-1");
  await dlg.getByLabel("الدور").selectOption({ label: role });
  await dlg.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تم الحفظ.")).toBeVisible();
}

test("whoever delivers creates and validates without a single price", async ({ page }) => {
  await login(page, "admin", "secret-pass-1");
  // sees sale prices elsewhere: the pre-delivery has its own level
  await person(page, "مسؤول تسليم", ["عرض التسليمات المسبقة", "إنشاء وتعديل تسليم مسبق (مسودة)", "اعتماد التسليم المسبق (ينشئ أمر البيع والتسليم والفاتورة والدفعة)", "اعتماد الأوامر والفواتير (بدونها: تتحرك البضاعة في المخزن ويبقى الأمر والفاتورة والإشعار مسودة)", "رؤية أسعار البيع"], "deliverer");
  await page.context().clearCookies();
  await login(page, "deliverer", "deliver-pass-1");
  await page.goto("/pre-deliveries/new");
  await page.getByPlaceholder("ابحث عن عميل…").click();
  await page.getByRole("option", { name: /شركة النور/ }).click();
  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "المخزن الرئيسي" });
  await addItem(page, "شيبس حار");
  await expect(page.getByLabel("الكمية")).toHaveValue("1");
  await expect(page.getByLabel("السعر")).toHaveCount(0);
  await expect(page.getByLabel("خصم %")).toHaveCount(0);
  await expect(page.getByText("إجمالي تقريبي (قبل الضريبة)")).toHaveCount(0);
  await page.getByLabel("الكمية").fill("7");
  await page.screenshot({ path: "e2e/shots/v45-pre-delivery-no-prices-form.png", fullPage: true });
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await page.waitForURL(/\/pre-deliveries\/\d+$/);
  await page.getByRole("button", { name: "اعتماد" }).click();
  await page.getByRole("button", { name: "نعم، تابع" }).click();
  await expect(page.getByText("تم الاعتماد وأُنشئت المستندات في أودو.")).toBeVisible();
  await expect(page.getByText("مطابق", { exact: true })).toHaveCount(3); // quantities only
  await expect(page.getByRole("columnheader", { name: "السعر" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "إلغاء وعكس المستندات" })).toHaveCount(0);
  await page.screenshot({ path: "e2e/shots/v45-pre-delivery-no-prices.png", fullPage: true });
  const url = page.url(), id = url.split("/").pop();
  // nor in what the browser receives (7 × 10), nor on paper, nor in Excel
  const html = await (await page.request.get(url)).text();
  expect(html).toContain("prices_hidden");
  expect(html).not.toMatch(/amount_total\\?":(70|[1-9])/);
  expect(html).not.toMatch(/price_unit\\?":[1-9]/);
  expect((await page.request.get(`/api/print/advance_delivery/html/${id}`)).status()).toBe(403);
  await page.goto("/pre-deliveries?state=validated");
  await expect(page.getByRole("row").filter({ hasText: "شركة النور" }).first()).toContainText("—");
  await expect(page.getByText("70.00")).toHaveCount(0);

  // the same person, once allowed
  await page.context().clearCookies();
  await login(page, "admin", "secret-pass-1");
  await page.goto("/settings/roles");
  await page.getByRole("button", { name: /مسؤول تسليم/ }).click();
  await page.getByLabel(/رؤية الأسعار والمبالغ في التسليم المسبق/).check();
  await page.screenshot({ path: "e2e/shots/v45-role.png", fullPage: true });
  await page.getByRole("button", { name: "حفظ التعديلات" }).click();
  await expect(page.getByText("تم حفظ الدور.")).toBeVisible();
  await page.context().clearCookies();
  await login(page, "deliverer", "deliver-pass-1");
  await page.goto(url);
  await expect(page.getByRole("columnheader", { name: "السعر" })).toBeVisible();
  await expect(page.getByText("70.00").first()).toBeVisible();
});

test("a role without the permission neither sees nor opens them", async ({ page }) => {
  await login(page, "sara", "sara-pass-123");
  await expect(page.getByRole("link", { name: "التسليم المسبق" })).toHaveCount(0);
  await page.goto("/pre-deliveries");
  await page.waitForURL(/forbidden/);
});
