import { expect, test, type Page } from "@playwright/test";
import { waNumber } from "../src/lib/whatsapp";

// Users come from seed.ts; "سارة" may only see supply orders
async function login(page: Page, username = "admin", password = "secret-pass-1") {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("اسم المستخدم").fill(username);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "دخول" }).click();
  await page.waitForURL("/");
}

test("phones become WhatsApp numbers", () => {
  for (const [typed, want] of [["01001234567", "201001234567"], ["0100 123 4567", "201001234567"], ["+20 100 123 4567", "201001234567"], ["00201001234567", "201001234567"],
    ["1001234567", "201001234567"], ["٠١٠٠١٢٣٤٥٦٧", "201001234567"], ["01001234567 / 0123", "201001234567"], ["+971 50 123 4567", "971501234567"], ["", ""], ["123", ""], ["abc", ""]]) {
    expect(waNumber(typed), typed).toBe(want);
  }
});

test("collect an invoice in two parts; the receipt opens and can be printed", async ({ page }) => {
  await login(page);
  await page.goto("/invoices/9001");
  await page.getByRole("button", { name: "تحصيل" }).click();
  const dlg = page.getByRole("dialog", { name: "تحصيل الفاتورة" });
  const save = dlg.getByRole("button", { name: "تحصيل الفاتورة" });
  await expect(dlg.getByLabel("المبلغ")).toHaveValue("300");
  await expect(save).toBeDisabled(); // which cash box is never guessed
  await dlg.getByLabel("تدخل خزينة").selectOption({ index: 1 });
  await dlg.getByLabel("المبلغ").fill("301");
  await expect(dlg.getByRole("alert")).toBeVisible();
  await expect(save).toBeDisabled();
  await dlg.getByLabel("المبلغ").fill("100");
  await expect(dlg.getByText("200.00")).toBeVisible();
  await save.click();
  await expect(page).toHaveURL(/\/cash\/\d+$/);
  await expect(page.getByRole("heading", { name: "إيصال قبض" })).toBeVisible();
  await expect(page.locator("article").getByText("100.00", { exact: true })).toBeVisible();
  // on paper: the receipt alone
  await page.emulateMedia({ media: "print" });
  await expect(page.locator("aside").first()).toBeHidden();
  await expect(page.getByRole("button", { name: "طباعة الإيصال" })).toBeHidden();
  await expect(page.locator("article")).toBeVisible();
  await page.screenshot({ path: "e2e/shots/v6-receipt-print.png" });
  await page.emulateMedia({ media: "screen" });
  await page.getByRole("link", { name: "INV/2026/09001" }).click();
  await expect(page.getByText("مدفوعة جزئياً").first()).toBeVisible();
  await page.getByRole("button", { name: "تحصيل" }).click();
  await expect(dlg.getByLabel("المبلغ")).toHaveValue("200");
  await dlg.getByLabel("تدخل خزينة").selectOption({ index: 1 });
  await save.click();
  await page.getByRole("link", { name: "INV/2026/09001" }).click();
  await expect(page.getByRole("button", { name: "تحصيل" })).toHaveCount(0);
});

test("WhatsApp opens with the message written, and keeps a new number", async ({ page }) => {
  await login(page);
  await page.goto("/invoices/9001");
  await page.getByRole("button", { name: "واتساب" }).click();
  const dlg = page.getByRole("dialog", { name: "إرسال بالواتساب" });
  await expect(dlg.getByLabel("الرسالة")).toHaveValue(/INV\/2026\/09001/);
  await dlg.getByLabel("رقم الواتساب").fill("12");
  await expect(dlg.getByRole("button", { name: "فتح واتساب" })).toBeDisabled();
  await dlg.getByLabel("رقم الواتساب").fill("01001234567");
  await expect(dlg.getByRole("link", { name: "فتح واتساب" })).toHaveAttribute("href", /^https:\/\/wa\.me\/201001234567\?text=.*INV%2F2026%2F09001/);
  await expect(dlg.getByRole("link", { name: /نزّل ملف PDF/ })).toHaveAttribute("href", "/api/print/invoice/pdf/9001");
  await page.goto("/accounting/balances/customer/10");
  await page.getByRole("button", { name: "واتساب" }).click();
  await expect(dlg.getByLabel("الرسالة")).toHaveValue(/كشف حسابكم/);
});

test("the customer's page: account, last prices, and a new order from the last one", async ({ page }) => {
  await login(page);
  await page.goto("/partners");
  await expect(page.getByText("متأخر 12 يوم")).toBeVisible();
  await page.getByRole("link", { name: "شركة النور للتجارة" }).click();
  await expect(page.getByText("800.00").first()).toBeVisible();
  await expect(page.getByRole("row", { name: /شيبس حار/ })).toContainText("9.50");
  await page.screenshot({ path: "e2e/shots/v6-partner.png", fullPage: true });
  await page.getByRole("button", { name: "الهاتف وحد الائتمان" }).click();
  await page.getByRole("dialog").getByLabel("حد الائتمان").fill("700");
  await page.getByRole("dialog").getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تجاوز الحد")).toBeVisible();
  await page.getByRole("link", { name: "كرّر آخر طلب" }).click();
  await expect(page).toHaveURL(/orders\/new\?partner=10&repeat=1/);
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await expect(page.locator("tbody tr").first().getByLabel("الكمية")).toHaveValue("40");
  await expect(page.getByRole("alert").filter({ hasText: "متأخر في السداد" })).toBeVisible();
  // a wide table scrolls inside its card, never the whole page
  await page.setViewportSize({ width: 1290, height: 850 });
  await page.locator("tbody tr").first().locator("td.font-bold").evaluate((el) => { el.style.minWidth = "60rem"; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1290);
  await expect(page.getByText("تجاوز حد الائتمان.")).toBeVisible(); // it warns, it does not block:
  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "المخزن الرئيسي" });
  await page.getByRole("button", { name: /إنشاء الأمر/ }).click();
  await expect(page).toHaveURL(/\/orders\/\d+$/);
  await page.getByRole("link", { name: "طلب جديد مثله" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(2);
});

test("repeat the last order from the form itself", async ({ page }) => {
  await login(page);
  await page.goto("/orders/new");
  await page.getByPlaceholder("ابحث عن عميل…").click();
  await page.getByRole("option", { name: /شركة النور/ }).click();
  await page.getByRole("button", { name: "كرّر آخر طلب" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "كرّر آخر طلب" })).toHaveCount(0);
  await expect(page.locator("tbody tr").nth(1).getByLabel("خصم %")).toHaveValue("10"); // today's price for this customer
});

test("stock: shortages, negative and slow items, per warehouse", async ({ page }) => {
  await login(page);
  await page.goto("/stock");
  await expect(page.locator("tbody tr")).toHaveCount(4);
  await page.screenshot({ path: "e2e/shots/v6-stock.png", fullPage: true });
  await page.getByRole("link", { name: "رصيد سالب (1)" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody tr")).toContainText("-7");
  await page.getByRole("link", { name: "نواقص (1)" }).click();
  await expect(page.locator("tbody tr")).toContainText("عصير");
  for (const list of ["stock", "partners"]) expect((await page.request.get(`/api/export/${list}`)).status()).toBe(200);
});

test("who may not collect, see partners or stock, does not", async ({ page }) => {
  await login(page, "sara", "sara-pass-123");
  for (const url of ["/partners", "/partners/customer/10", "/stock", "/cash/1", "/invoices/9001"]) {
    await page.goto(url);
    await expect(page, url).toHaveURL(/forbidden/);
  }
  for (const list of ["stock", "partners"]) expect((await page.request.get(`/api/export/${list}`)).status()).toBe(403);
  await page.goto("/orders/101");
  await expect(page.getByRole("link", { name: "شركة النور للتجارة" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "طلب جديد مثله" })).toHaveCount(0);
});
