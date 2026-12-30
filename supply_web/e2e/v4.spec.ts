import http from "node:http";
import { expect, test, type Page } from "@playwright/test";

// Needs the users of app.spec.ts or seed.ts
test.describe.configure({ mode: "serial" });
const MOCK = process.env.E2E_MOCK ?? "http://localhost:8070";
const MAIN = "المخزن الرئيسي";

async function login(page: Page, username = "admin", password = "secret-pass-1") {
  await page.goto("/login");
  await page.getByLabel("اسم المستخدم").fill(username);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "دخول" }).click();
  await page.waitForURL("/");
}
const warehouse = (page: Page) => page.getByLabel("المخزن", { exact: true });
async function customer(page: Page) {
  await page.getByPlaceholder("ابحث عن عميل…").click();
  await page.getByRole("option", { name: /شركة النور/ }).click();
}
/** Like a barcode gun: characters and Enter with no pause, not waiting for anything. */
async function burst(page: Page, codes: string[]) {
  for (const c of codes) await page.keyboard.type(`${c}\n`);
}

test("a gun scanning faster than the server loses nothing, on every form", async ({ page }) => {
  await login(page);
  for (const [url, label] of [["/orders/new", "مسح باركود صنف"], ["/sales/new", "مسح باركود صنف أو رقم تشغيلة"], ["/pre-deliveries/new", "مسح باركود صنف"]] as const) {
    await page.goto(url);
    await page.getByLabel(label).click();
    await fetch(`${MOCK}/__mode?m=slow`);
    await burst(page, ["6221000000010", "6221000000027", "6221000000010", "6221000000010", "6221000000027"]);
    await fetch(`${MOCK}/__mode?m=up`);
    await expect(page.locator("tbody tr")).toHaveCount(2, { timeout: 15_000 });
    await expect(page.locator("tbody tr").nth(0).getByLabel("الكمية")).toHaveValue("3");
    await expect(page.locator("tbody tr").nth(1).getByLabel("الكمية")).toHaveValue("2");
    await expect(page.getByLabel(label)).toBeFocused();
  }
});

test("scanning into a saved order: each code reaches Odoo once, in order", async ({ page }) => {
  await login(page);
  await page.goto("/orders/102");
  await page.locator("#scan").click();
  await burst(page, ["6221000000041", "6221000000010", "6221000000041", "0000", "6221000000041"]);
  await expect(page.getByRole("row", { name: /ملح/ })).toContainText("203"); // 200 ordered + 3 scans
  await expect(page.getByRole("row", { name: /شيبس حار/ })).toBeVisible();
});

test("the warehouse is asked for, never guessed; it can be set later on an order without one", async ({ page }) => {
  await login(page);
  for (const [url, button] of [["/orders/new", /إنشاء الأمر/], ["/sales/new", /إنشاء عرض السعر/]] as const) {
    await page.goto(url);
    await customer(page);
    await page.getByPlaceholder(/ابحث عن صنف/).fill("ملح");
    await page.getByRole("option", { name: /ملح/ }).click();
    await expect(warehouse(page)).toHaveValue("");
    await expect(page.getByRole("button", { name: button })).toBeDisabled();
    await warehouse(page).selectOption({ label: "فرع الإسكندرية" });
    await page.getByRole("button", { name: button }).click();
    await page.waitForURL(/\/\d+$/);
    await expect(page.getByText("فرع الإسكندرية").first()).toBeVisible();
  }
  // a mistake in the header is corrected without starting over
  await page.getByRole("button", { name: "تعديل بيانات الأمر" }).click();
  await page.getByRole("dialog").getByLabel("المخزن", { exact: true }).selectOption({ label: MAIN });
  await page.getByRole("dialog").getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تم حفظ بيانات الأمر.")).toBeVisible();
  await expect(page.locator("main").getByText(MAIN).first()).toBeVisible();

  await page.goto("/orders/102");
  await expect(page.locator("main").getByText("لم يُحدَّد مخزن لهذا الأمر")).toBeVisible();
  await page.getByRole("button", { name: "تعديل بيانات الأمر" }).click();
  await page.getByRole("dialog").getByLabel("المخزن", { exact: true }).selectOption({ label: MAIN });
  await page.getByRole("dialog").getByLabel("رقم أمر التوريد").fill("PO-78");
  await page.getByRole("dialog").getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("لم يُحدَّد مخزن لهذا الأمر")).toHaveCount(0);
  await expect(page.getByText("PO-78").first()).toBeVisible();
  await page.screenshot({ path: "e2e/shots/v4-order-warehouse.png", fullPage: true });
});

test("a carton is a carton: its own row, or its pieces on a row of pieces", async ({ page }) => {
  await login(page);
  await page.goto("/sales/new");
  const scan = page.getByLabel("مسح باركود صنف أو رقم تشغيلة");
  await scan.click();
  await burst(page, ["16221000000010"]);
  const rows = page.locator("tbody tr");
  await expect(rows.first().getByLabel("الوحدة")).toHaveValue("2");
  await expect(rows.first().getByLabel("السعر")).toHaveValue("120");
  await burst(page, ["6221000000010"]); // a loose piece is not a carton
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).getByLabel("الوحدة")).toHaveValue("1");
  await burst(page, ["16221000000010"]);
  await expect(rows.first().getByLabel("الكمية")).toHaveValue("2");
});

test("prices are the customer's own and follow the quantity; a typed price stays; missing stock is said", async ({ page }) => {
  await login(page);
  await page.goto("/orders/new");
  await warehouse(page).selectOption({ label: MAIN });
  const item = page.getByPlaceholder(/ابحث عن صنف/);
  await item.fill("ملح");
  await expect(page.getByRole("option", { name: /ملح/ })).toContainText("900"); // what the warehouse has
  await page.getByRole("option", { name: /ملح/ }).click();
  await item.fill("جبنة");
  await page.getByRole("option", { name: /جبنة/ }).click();
  const salt = page.locator("tbody tr").nth(0), chips = page.locator("tbody tr").nth(1);
  await expect(salt.getByLabel("السعر")).toHaveValue("5");
  await customer(page);
  await expect(chips.getByLabel("خصم %")).toHaveValue("10");
  await salt.getByLabel("الكمية").fill("100");
  await expect(salt.getByLabel("السعر")).toHaveValue("4.5");
  await salt.getByLabel("السعر").fill("4");
  await salt.getByLabel("الكمية").fill("1000");
  await expect(salt.getByText("المتاح في المخزن")).toBeVisible();
  await expect(salt.getByLabel("السعر")).toHaveValue("4");
  await page.screenshot({ path: "e2e/shots/v4-new-order.png", fullPage: true });
});

test("counting starts from zero; only what was counted moves; the reservation of the rest is left alone", async ({ page }) => {
  await login(page);
  await page.goto("/orders/new");
  await customer(page);
  await warehouse(page).selectOption({ label: MAIN });
  for (const [name, qty] of [["شيبس حار", 30], ["ملح", 4]] as const) {
    await page.getByPlaceholder(/ابحث عن صنف/).fill(name);
    await page.getByRole("option", { name: new RegExp(name) }).first().click();
    await page.getByLabel("الكمية").last().fill(String(qty));
  }
  await page.getByRole("button", { name: /إنشاء الأمر/ }).click();
  await page.getByRole("button", { name: /تأكيد الأمر/ }).click();
  await page.getByRole("button", { name: "نعم، تابع" }).click();
  await page.getByRole("button", { name: /تجهيز التسليم/ }).click();
  await page.waitForURL(/\/warehouse\/\d+$/);
  const hot = page.getByRole("spinbutton", { name: "كمية شيبس حار", exact: true });
  await expect(hot).toHaveValue("0");
  await expect(page.getByText("محجوز في أودو:").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /تأكيد التسليم/ })).toBeDisabled();
  await page.locator("#pscan").click();
  await burst(page, ["16221000000010", "6221000000010", "16221000000010"]);
  await expect(hot).toHaveValue("25");
  await page.screenshot({ path: "e2e/shots/v4-counting.png", fullPage: true });
  await page.getByRole("button", { name: "حفظ الكميات" }).click();
  await expect(page.getByText("تم حفظ الكميات.")).toBeVisible();
  const calls = (await (await fetch(`${MOCK}/__calls`, { headers: { Authorization: "Bearer test-key" } })).json()) as { method: string; body: { lines: unknown[] } }[];
  expect(calls.filter((c) => c.method === "picking_save").at(-1)!.body.lines).toHaveLength(1); // the salt was not touched
  await expect(hot).toHaveValue("25");
  await page.getByRole("button", { name: /تأكيد التسليم/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "تأكيد" }).click();
  await expect(page.getByText(/أُنشئ إذن للمتبقي/)).toBeVisible();
});

test("transfer: scanned, in cartons, against what the source has", async ({ page }) => {
  await login(page);
  await page.goto("/warehouse/transfer");
  await page.getByLabel("من مخزن").selectOption("2");
  await page.getByLabel("إلى مخزن").selectOption("1");
  await page.getByLabel("مسح باركود صنف").click();
  await burst(page, ["16221000000010"]);
  await expect(page.getByText("المتاح في المخزن")).toBeVisible(); // 12 wanted, 5 there
  await page.getByRole("button", { name: "إنشاء إذن التحويل" }).click();
  await page.waitForURL(/\/warehouse\/\d+$/);
  await expect(page.getByRole("row", { name: /شيبس حار/ })).toContainText("كرتونة 12");
  await expect(page.getByRole("button", { name: /تأكيد التحويل/ })).toBeVisible();
});

test("who may not see prices gets none: printed invoice, quote, screens", async ({ page, browser }) => {
  await login(page);
  // an invoice exists
  await page.goto("/orders/101");
  await page.getByRole("button", { name: /تجهيز التسليم/ }).click();
  await page.waitForURL(/\/warehouse\/\d+$/);
  await page.getByRole("button", { name: "تعبئة كل المطلوب" }).click();
  await page.getByRole("button", { name: /تأكيد التسليم/ }).click();
  await expect(page.getByText("تم التنفيذ.")).toBeVisible();
  await page.goto("/orders/101");
  await page.getByRole("button", { name: "إنشاء فاتورة من الفعلي" }).click();
  const href = await page.getByRole("link", { name: "طباعة" }).first().getAttribute("href");
  expect((await page.request.get(href!)).status()).toBe(200);

  // a role with printing and invoices, without prices
  await page.goto("/settings/roles");
  await page.getByRole("button", { name: /دور جديد/ }).click();
  await page.getByLabel("اسم الدور").fill("بلا أسعار");
  for (const p of ["عرض أوامر التوريد", /طباعة/, /عرض الفواتير/]) await page.getByLabel(p).first().check();
  await page.getByRole("button", { name: "إنشاء الدور" }).click();
  await expect(page.getByText("تم حفظ الدور.")).toBeVisible();
  await page.goto("/settings/users");
  await page.getByRole("button", { name: /مستخدم جديد/ }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("الاسم").fill("كريم");
  await dlg.getByLabel("اسم المستخدم").fill("karim");
  await dlg.getByLabel(/كلمة المرور/).fill("karim-pass-1");
  await dlg.getByLabel("الدور").selectOption({ label: "بلا أسعار" });
  await dlg.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تم الحفظ.")).toBeVisible();

  const other = await (await browser.newContext({ baseURL: new URL(page.url()).origin, locale: "ar-EG" })).newPage();
  await login(other, "karim", "karim-pass-1");
  expect((await other.request.get(href!)).status()).toBe(403);
  await other.goto("/orders/101");
  await expect(other.getByRole("link", { name: "طباعة" })).toHaveCount(0);
  await other.goto(href!.replace("/api/print/invoice/html/", "/invoices/"));
  await expect(other.getByText("الأسعار مخفية حسب صلاحياتك.")).toBeVisible();
  await expect(other.getByRole("columnheader", { name: "السعر" })).toHaveCount(0);
  expect(await other.content()).not.toContain("400.00");
  await other.close();
});

test("guessing a password is stopped after five tries, for that name only", async ({ page }) => {
  await page.goto("/login");
  const attempt = async (name: string, password: string) => {
    await page.getByLabel("اسم المستخدم").fill(name);
    await page.getByLabel("كلمة المرور").fill(password);
    await page.getByRole("button", { name: "دخول" }).click();
  };
  for (let i = 0; i < 5; i++) {
    const answered = page.waitForResponse((r) => r.request().method() === "POST");
    await attempt("karim", `guess-number-${i}`);
    await answered;
    await expect(page.locator("form [role=alert]")).toContainText("غير صحيحة");
  }
  await attempt("karim", "karim-pass-1"); // even the right one waits now
  await expect(page.locator("form [role=alert]")).toContainText("محاولات كثيرة");
  await login(page); // everybody else works
});

test("direct unencrypted access is sent to the secure address; responses carry the protection headers", async ({ request, baseURL }) => {
  const port = Number(new URL(baseURL!).port);
  const get = (headers: Record<string, string>) => new Promise<http.IncomingMessage>((ok, bad) => http.get({ host: "127.0.0.1", port, path: "/orders?q=1", headers }, ok).on("error", bad));
  const plain = await get({ host: "161.0.0.1:3200" });
  expect(plain.statusCode).toBe(307);
  expect(plain.headers.location).toBe("https://supply.example.test/orders?q=1");
  const secure = await get({ host: "supply.example.test", "x-forwarded-proto": "https" });
  expect(secure.headers.location).toBe("/login"); // the app itself answers
  const res = await request.get("/login");
  expect(res.headers()["x-powered-by"]).toBeUndefined();
  expect(res.headers()["x-frame-options"]).toBe("SAMEORIGIN");
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
});

test("dates are the business's own, wherever the phone thinks it is", async ({ browser, baseURL }) => {
  const seen: string[] = [];
  for (const timezoneId of ["America/Los_Angeles", "Asia/Tokyo"]) {
    const page = await (await browser.newContext({ baseURL, locale: "ar-EG", timezoneId })).newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await login(page);
    await page.goto("/orders/101");
    await page.waitForLoadState("networkidle");
    seen.push((await page.locator("main").innerText()).match(/\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/)![0]);
    expect(errors).toEqual([]);
    await page.close();
  }
  expect(seen[0]).toBe(seen[1]);
});
