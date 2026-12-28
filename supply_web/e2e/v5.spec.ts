import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

// Users come from seed.ts

async function login(page: Page, username = "admin", password = "secret-pass-1", lands: string | RegExp = "/") {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("اسم المستخدم").fill(username);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "دخول" }).click();
  await page.waitForURL(lands);
}
const addItem = async (page: Page, name: string) => {
  await page.getByPlaceholder(/ابحث عن صنف/).fill(name);
  await page.getByRole("option", { name: new RegExp(name) }).click();
};
const asks = (page: Page) => page.getByRole("dialog", { name: "لديك بيانات لم تُحفظ" });

test("unsaved work is asked about: links, the back button, sign-out; saving asks nothing", async ({ page }) => {
  await login(page);
  await page.goto("/orders");
  await page.getByRole("link", { name: /أمر توريد جديد/ }).click();
  await page.waitForURL("/orders/new");
  await addItem(page, "ملح");

  await page.getByRole("link", { name: "الفواتير", exact: true }).click();
  await expect(asks(page)).toBeVisible();
  await page.getByRole("button", { name: "البقاء في الصفحة" }).click();
  await expect(page).toHaveURL("/orders/new");
  await expect(page.locator("tbody tr")).toHaveCount(1);

  await page.goBack();
  await expect(asks(page)).toBeVisible();
  await page.getByRole("button", { name: "البقاء في الصفحة" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);

  await page.getByRole("button", { name: "تسجيل الخروج" }).first().click();
  await expect(asks(page)).toBeVisible();
  await page.getByRole("button", { name: "البقاء في الصفحة" }).click();

  await page.goBack();
  await page.getByRole("button", { name: "المغادرة دون حفظ" }).click();
  await expect(page).toHaveURL("/orders");

  // saved: nothing to ask, and "back" does not return to the filled form
  await page.goto("/orders/new");
  await page.getByPlaceholder("ابحث عن عميل…").click();
  await page.getByRole("option", { name: /شركة النور/ }).click();
  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "المخزن الرئيسي" });
  await addItem(page, "ملح");
  await page.getByRole("button", { name: /إنشاء الأمر/ }).click();
  await expect(page).toHaveURL(/\/orders\/\d+$/);
  await page.getByRole("link", { name: "الفواتير", exact: true }).click();
  await expect(page).toHaveURL("/invoices");
});

test("an empty price cannot be sent, and a zero one is pointed out", async ({ page }) => {
  await login(page);
  await page.goto("/orders/new");
  await page.getByPlaceholder("ابحث عن عميل…").click();
  await page.getByRole("option", { name: /شركة النور/ }).click();
  await page.getByLabel("المخزن", { exact: true }).selectOption({ label: "المخزن الرئيسي" });
  await addItem(page, "ملح");
  const price = page.locator("tbody tr").first().getByLabel(/السعر/);
  await price.fill("");
  await expect(page.getByRole("button", { name: /إنشاء الأمر/ })).toBeDisabled();
  await price.fill("0");
  await expect(page.getByText("السعر صفر")).toBeVisible();
  await expect(page.getByRole("button", { name: /إنشاء الأمر/ })).toBeEnabled();
});

test("a form dialog survives a stray click once something is typed", async ({ page }) => {
  await login(page);
  await page.goto("/settings/users");
  await page.getByRole("button", { name: /مستخدم جديد/ }).click();
  const dialog = page.getByRole("dialog");
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0); // nothing typed: closes as before
  await page.getByRole("button", { name: /مستخدم جديد/ }).click();
  await dialog.getByLabel("الاسم").fill("نص طويل كُتب للتو");
  await page.mouse.click(5, 5);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(dialog.getByLabel("الاسم")).toHaveValue("نص طويل كُتب للتو");
});

test("the new-operation menu explains each document and shows only what is allowed", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "عملية جديدة" }).first().click();
  const menu = page.getByRole("dialog", { name: "ماذا تريد أن تسجّل؟" });
  await expect(menu.getByRole("link")).toHaveCount(10);
  await menu.getByRole("link", { name: /قبض نقدية/ }).click();
  await expect(page).toHaveURL(/\/cash/);
  await expect(page.getByRole("dialog")).toBeVisible(); // the receipt opens by itself
  await page.context().clearCookies();
  await login(page, "sara", "sara-pass-123");
  await expect(page.getByRole("button", { name: "عملية جديدة" })).toHaveCount(0);
});

test("lists: period, order and filters live in the address; Excel holds the same rows", async ({ page }) => {
  await login(page);
  await page.goto("/orders");
  await expect(page.getByRole("link", { name: "SUP/2026/00101" }).first()).toBeVisible();
  await page.getByRole("combobox", { name: "الترتيب", exact: true }).selectOption("high");
  await expect(page).toHaveURL(/sort=high/);
  const first = page.locator("tbody a[href^='/orders/1']").first();
  await expect(first).toContainText("SUP/2026/00101"); // 1,000 is above 600
  await page.getByRole("combobox", { name: "الترتيب", exact: true }).selectOption("low");
  await expect(first).not.toContainText("SUP/2026/00101");
  await page.getByLabel("إلى تاريخ").fill("2020-01-01");
  await expect(page).toHaveURL(/to=2020-01-01/);
  await expect(page.locator("tbody a[href^='/orders/1']")).toHaveCount(0);
  await page.goBack();
  await expect(first).toBeVisible();
  await page.getByRole("link", { name: /مسح كل المرشحات/ }).click();
  await expect(page).toHaveURL("/orders");

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "تصدير Excel" }).click();
  const file = (await (await download).path())!;
  execFileSync("unzip", ["-tq", file]);
  const sheet = execFileSync("unzip", ["-p", file, "xl/worksheets/sheet1.xml"]).toString();
  expect(sheet).toContain("SUP/2026/00101");
  expect(sheet).toMatch(/<v>1000<\/v>/); // an amount is a number, not text
  for (const url of ["/sales", "/purchases", "/invoices", "/cash", "/expenses", "/accounting/balances", "/warehouse", "/pre-deliveries", "/pre-receipts"]) {
    await page.goto(url);
    const href = await page.getByRole("link", { name: "تصدير Excel" }).getAttribute("href");
    const res = await page.request.get(href!);
    expect(res.status(), url).toBe(200);
    expect((await res.body()).subarray(0, 2).toString(), url).toBe("PK");
  }
});

test("Excel follows permissions: no amounts without prices, nothing without the screen", async ({ page }) => {
  await login(page);
  await login(page, "sara", "sara-pass-123");
  const res = await page.request.get("/api/export/orders");
  expect(res.status()).toBe(200);
  const { writeFileSync, mkdtempSync } = await import("node:fs");
  const file = `${mkdtempSync("e2e/.results/x-")}/a.xlsx`;
  writeFileSync(file, await res.body());
  const sheet = execFileSync("unzip", ["-p", file, "xl/worksheets/sheet1.xml"]).toString();
  expect(sheet).toContain("SUP/2026/00101");
  const sees = await page.goto("/orders").then(() => page.getByText(/1,000\.00/).count());
  expect(/<v>1000<\/v>/.test(sheet)).toBe(sees > 0);
  expect((await page.request.get("/api/export/cash")).status()).toBe(403);
  expect((await page.request.get("/api/export/nothing")).status()).toBe(400);
  await page.context().clearCookies();
  expect((await page.request.get("/api/export/orders", { maxRedirects: 0 })).status()).not.toBe(200);
});

test("a user without the orders screen starts on a screen of theirs", async ({ page }) => {
  await login(page);
  await page.goto("/settings/roles");
  await page.getByRole("button", { name: /دور جديد/ }).click();
  await page.getByLabel("اسم الدور").fill("خزينة فقط");
  await page.getByLabel("عرض الخزائن وحركتها").check();
  await page.getByRole("button", { name: "إنشاء الدور" }).click();
  await expect(page.getByText("تم حفظ الدور.")).toBeVisible();
  await page.goto("/settings/users");
  await page.getByRole("button", { name: /مستخدم جديد/ }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("الاسم").fill("كريم");
  await dlg.getByLabel("اسم المستخدم").fill("karim");
  await dlg.getByLabel(/كلمة المرور/).fill("karim-pass-1");
  await dlg.getByLabel("الدور").selectOption({ label: "خزينة فقط" });
  await dlg.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تم الحفظ.")).toBeVisible();
  await page.context().clearCookies();
  await login(page, "karim", "karim-pass-1", /\/cash$/);
  await page.goto("/orders");
  await expect(page).toHaveURL(/forbidden/);
  await page.getByRole("link", { name: /العودة/ }).click();
  await expect(page).toHaveURL(/\/cash$/);
});

test("a new password signs the other devices out and keeps this one", async ({ page, browser, baseURL }) => {
  await login(page, "karim", "karim-pass-1", /\/cash$/);
  const other = await (await browser.newContext({ baseURL })).newPage();
  await login(other, "karim", "karim-pass-1", /\/cash$/);
  await page.goto("/account");
  await page.getByLabel("كلمة المرور الحالية").fill("not-it-at-all");
  await page.getByLabel(/كلمة المرور الجديدة/).fill("karim-pass-2");
  await page.getByLabel("أعد كتابة الجديدة").fill("karim-pass-2");
  await page.getByRole("button", { name: "تغيير كلمة المرور" }).click();
  await expect(page.getByText("كلمة المرور الحالية غير صحيحة.")).toBeVisible();
  await page.getByLabel("كلمة المرور الحالية").fill("karim-pass-1");
  await page.getByLabel(/كلمة المرور الجديدة/).fill("karim-pass-2");
  await page.getByLabel("أعد كتابة الجديدة").fill("karim-pass-2");
  await page.getByRole("button", { name: "تغيير كلمة المرور" }).click();
  await expect(page.getByText(/تغيّرت كلمة المرور/)).toBeVisible();
  await page.goto("/cash");
  await expect(page).toHaveURL(/\/cash$/);
  await other.goto("/cash");
  await expect(other).toHaveURL(/\/login/);
});

test("a wrong address is answered in Arabic inside the app", async ({ page }) => {
  await login(page);
  for (const url of ["/orders/999999", "/no-such-screen"]) {
    await page.goto(url);
    await expect(page.getByText(/لم نجد ما تبحث عنه|غير موجود/).first()).toBeVisible();
  }
});

test("on a phone tables are cards and nothing scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await login(page);
  for (const url of ["/sales", "/purchases", "/invoices", "/cash", "/expenses", "/accounting/balances", "/orders/101", "/settings/users"]) {
    await page.goto(url);
    await page.waitForLoadState("networkidle");
    const wide = await page.locator("main table").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0 && e.parentElement!.scrollWidth > e.parentElement!.clientWidth + 1).length);
    expect(wide, url).toBe(0);
    await page.screenshot({ path: `e2e/shots/v5-phone${url.replaceAll("/", "-")}.png`, fullPage: true });
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/sales");
  await page.screenshot({ path: "e2e/shots/v5-phone-dark.png" });
});
