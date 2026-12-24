import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { Entry } from "../src/lib/offline/outbox";
import { onRoute, saleTotal, weekday, withPending, type VanPack } from "../src/lib/van";

const MOCK = process.env.E2E_MOCK!;
async function login(page: Page, username = "admin", password = "secret-pass-1") {
  await page.goto("/login");
  await page.getByLabel("اسم المستخدم").fill(username);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "دخول" }).click();
  await page.waitForURL((u) => u.pathname !== "/login");
}
const calls = async (method: string) => ((await (await fetch(`${MOCK}/__calls`, { headers: { Authorization: "Bearer test-key" } })).json()) as { method: string; body: Record<string, unknown> }[]).filter((c) => c.method === method);
const mode = (m: string) => fetch(`${MOCK}/__mode?m=${m}`);
/** The van page and its files are on the device: as after a first visit with a network. */
async function openVan(page: Page) {
  await page.goto("/van");
  await expect(page.getByRole("heading", { name: "سيارة ١" })).toBeVisible();
  await expect(page.getByText("هذه الشاشة تفتح وتعمل بدون إنترنت على هذا الجهاز.")).toBeVisible({ timeout: 20_000 });
}
const customer = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });
const banner = (page: Page) => page.getByRole("status").filter({ hasText: "ولم تُرسل بعد" });
const offline = async (ctx: BrowserContext, off: boolean) => { await ctx.setOffline(off); };

test.use({ viewport: { width: 390, height: 844 } });

test("what is not sent yet counts at once, and only once", () => {
  const pack = { day: "2026-12-24", cash: 100, customers: [{ id: 10, balance: 50 }], products: [{ id: 1, on_hand: 24, free: 24 }], invoices: [{ id: 7, residual: 80, partner_id: 10 }],
    route: [{ partner_id: 10, days: "3" }, { partner_id: 11, days: "" }, { partner_id: 12, days: "05" }], today: [], prices: {} } as unknown as VanPack;
  expect(weekday("2026-12-24")).toBe(3); // a Thursday, Monday being 0
  expect(onRoute(pack, "2026-12-24")).toEqual([10, 11]);
  expect(saleTotal([{ quantity: 3, price_unit: 1.005, discount: 0 }, { quantity: 1, price_unit: 10, discount: 12.5 }])).toBe(11.77);
  const line = { product_id: 1, name: "x", uom_id: 2, uom: "box", ratio: 12, quantity: 1, price_unit: 120, discount: 0 };
  const entries = [
    { key: "a", kind: "sale", at: "2026-12-24T08:00:00Z", payload: { partner_id: 10, partner: "p", lines: [line], paid: 20, total: 120 } },
    { key: "b", kind: "collect", at: "2026-12-24T09:00:00Z", payload: { partner_id: 10, partner: "p", amount: 80, invoice_id: 7 } },
  ] as unknown as Entry[];
  const now = withPending(pack, entries);
  expect([now.cash, now.customers[0].balance, now.products[0].free, now.invoices.length, now.today.map((v) => v.key)]).toEqual([200, 70, 12, 0, ["b", "a"]]);
  const synced = { ...pack, today: now.today } as VanPack;
  expect(withPending(synced, entries)).toBe(synced);
});

test("the manager sets up a van: salesman, warehouse, its own cash box and a route", async ({ page }) => {
  await login(page);
  await page.goto("/van");
  await expect(page.getByRole("alert").filter({ hasText: "لا توجد سيارة مخصصة لك" })).toBeVisible();
  await page.goto("/vans");
  await page.getByRole("button", { name: "سيارة جديدة" }).click();
  const dlg = page.getByRole("dialog", { name: "سيارة جديدة" });
  await expect(dlg.getByRole("button", { name: "حفظ" })).toBeDisabled();
  await dlg.getByLabel("اسم السيارة").fill("سيارة ١");
  await dlg.getByLabel("المندوب", { exact: true }).selectOption({ label: "مدير النظام" });
  await expect(dlg.getByLabel("المندوب", { exact: true }).getByRole("option", { name: "سارة" })).toHaveCount(0); // her role has no salesman mode
  await dlg.getByLabel("مخزن السيارة").selectOption({ label: "فرع الإسكندرية" });
  for (const name of ["شركة النور للتجارة", "بقالة السلام"]) {
    await dlg.getByRole("combobox", { name: "أضف عميلاً لخط السير…" }).fill(name.slice(0, 5));
    await dlg.getByRole("option", { name: new RegExp(name) }).click();
  }
  await expect(dlg.getByText("كل يوم")).toHaveCount(2);
  await dlg.getByRole("button", { name: "تقديم بقالة السلام" }).click();
  await dlg.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText("تم الحفظ.")).toBeVisible();
  await expect(page.getByRole("article").filter({ hasText: "سيارة ١" })).toContainText("2 عميل على خط السير");
  await page.screenshot({ path: "e2e/shots/v7-vans.png", fullPage: true });
});

test("a sale with a network: scanned, paid in part, recorded, on the receipt", async ({ page }) => {
  await login(page);
  await openVan(page);
  await expect(page.getByRole("listitem").getByRole("heading")).toHaveText(["بقالة السلام", "شركة النور للتجارة"]); // the route's order
  await page.screenshot({ path: "e2e/shots/v7-day.png", fullPage: true });
  await customer(page, "شركة النور").getByRole("button", { name: "بيع", exact: true }).click();
  const scan = page.getByRole("textbox", { name: "امسح باركود الصنف" });
  for (const code of ["6221000000010", "6221000000010", "16221000000010"]) { await scan.fill(code); await scan.press("Enter"); }
  await page.getByRole("searchbox", { name: "ابحث عن صنف" }).fill("ملح");
  await expect(page.getByRole("list", { name: "نتائج البحث" })).toContainText("4.50"); // the customer's own price list
  await page.getByRole("list", { name: "نتائج البحث" }).getByRole("button").click();
  const items = page.getByRole("list", { name: "أصناف البيع" }).getByRole("listitem");
  await expect(items.first().getByLabel("الكمية")).toHaveValue("14"); // a carton scanned after pieces counts as its twelve
  await expect(items.first()).toContainText("أكثر من المسجَّل في السيارة"); // 5 were recorded: a warning, not a wall
  const save = page.getByRole("button", { name: "تأكيد البيع" });
  await expect(save).toBeDisabled(); // cash or credit is never assumed
  await page.getByRole("button", { name: "جزء منه" }).click();
  await page.getByLabel("المبلغ المستلم").fill("500");
  await expect(save).toBeDisabled();
  await page.getByLabel("المبلغ المستلم").fill("100");
  await page.screenshot({ path: "e2e/shots/v7-sale.png", fullPage: true });
  await save.click();
  await expect(page.getByText("سُجّلت في أودو")).toBeVisible();
  await expect(page.locator("article")).toContainText("144.50");
  await page.screenshot({ path: "e2e/shots/v7-receipt.png", fullPage: true });
  const [sale] = (await calls("van_sale")).slice(-1);
  expect(sale.body).toMatchObject({ partner_id: 10, paid: 100 });
  await page.getByRole("button", { name: "العميل التالي" }).click();
  await expect(customer(page, "شركة النور")).toContainText("844.50");
  await expect(page.getByText("1 / 2")).toBeVisible();
});

test("no network at all: the app opens, sells, collects and visits; everything arrives once when it is back", async ({ page, context }) => {
  await login(page);
  await openVan(page);
  const before = { sale: (await calls("van_sale")).length, collect: (await calls("van_collect")).length, visit: (await calls("van_visit")).length };
  await offline(context, true);
  await page.goto("/orders").catch(() => {});
  await page.getByRole("link", { name: /وضع المندوب/ }).click(); // the offline page leads to what works
  await expect(page.getByRole("heading", { name: "سيارة ١" })).toBeVisible();

  await customer(page, "بقالة السلام").getByRole("button", { name: "بيع", exact: true }).click();
  await page.getByRole("searchbox", { name: "ابحث عن صنف" }).fill("جبنة");
  await page.getByRole("list", { name: "نتائج البحث" }).getByRole("button").click();
  await page.getByLabel("الكمية").fill("3");
  await page.waitForTimeout(300);
  await page.reload(); // the phone died in the middle
  await expect(page.getByLabel("الكمية")).toHaveValue("3");
  await page.getByRole("button", { name: "كل المبلغ" }).click();
  await page.getByRole("button", { name: "تأكيد البيع" }).click();
  await expect(page.getByText("محفوظة على الجهاز، وستُرسل إلى أودو وحدها.")).toBeVisible();
  await page.getByRole("button", { name: "العميل التالي" }).click();
  await expect(banner(page)).toContainText("1");

  await customer(page, "شركة النور").getByRole("button", { name: "تحصيل" }).click();
  await page.getByLabel("المبلغ المستلم").fill("50");
  await page.getByRole("button", { name: "تأكيد التحصيل" }).click();
  await page.getByRole("button", { name: "العميل التالي" }).click();
  await customer(page, "بقالة السلام").getByRole("button", { name: "بدون بيع" }).click();
  await page.getByRole("dialog").getByLabel("المحل مغلق").check();
  await page.getByRole("dialog").getByRole("button", { name: "تسجيل الزيارة" }).click();
  await expect(banner(page)).toContainText("3");
  await expect(page.getByText("2 / 2")).toBeVisible();
  await page.getByRole("button", { name: "العهدة" }).click();
  await expect(page.getByText("180.00")).toBeVisible(); // 100 + 30 + 50, known without asking anybody
  await expect(page.getByRole("button", { name: /تقفيل اليوم/ })).toBeDisabled();
  await page.screenshot({ path: "e2e/shots/v7-offline.png", fullPage: true });
  await page.reload();
  await expect(banner(page)).toContainText("3");
  expect((await calls("van_sale")).length).toBe(before.sale);

  await mode("down"); // the phone has a network, Odoo is away: still nothing lost
  await offline(context, false);
  await page.waitForTimeout(1500);
  await expect(banner(page)).toContainText("3");
  await mode("up");
  // the day's data was asked for before Odoo got the sale, and arrives after; no newer answer follows
  const old = await (await page.request.get("/api/van/pack")).json();
  let asked = 0;
  await page.route("**/api/van/pack", async (route) => {
    if (asked++) return route.abort();
    await page.waitForTimeout(3000);
    await route.fulfill({ json: { ...old, data: { ...old.data, made_at: new Date().toISOString() } } });
  });
  const answered = page.waitForResponse("**/api/van/pack");
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(banner(page)).toHaveCount(0, { timeout: 15_000 });
  await answered;
  await page.waitForTimeout(500);
  await expect(page.getByText("180.00")).toBeVisible();
  await page.reload(); // closed before any refresh: what was sent is still counted
  await expect(page.getByText("180.00")).toBeVisible();
  await page.unroute("**/api/van/pack");
  await page.reload();
  await expect(page.getByText("180.00")).toBeVisible();
  const [sales, collects, visits] = [await calls("van_sale"), await calls("van_collect"), await calls("van_visit")];
  expect([sales.length - before.sale, collects.length - before.collect, visits.length - before.visit]).toEqual([1, 1, 1]);
  expect(sales.at(-1)!.body).toMatchObject({ partner_id: 12, paid: 30, lines: [{ product_id: 2, quantity: 3, price_unit: 10 }] });
  expect(Date.parse(String(sales.at(-1)!.body.done_at))).toBeLessThan(Date.now()); // the hour it happened, not the hour it arrived
});

test("an answer lost on the way does not repeat the sale", async ({ page }) => {
  await login(page);
  await openVan(page);
  let lost = 0;
  await page.route("**/api/sync", async (route) => { if (lost++ === 0) { await route.fetch(); await route.abort(); } else await route.continue(); });
  await customer(page, "شركة النور").getByRole("button", { name: "تحصيل" }).click();
  await page.getByLabel("المبلغ المستلم").fill("20");
  await page.getByRole("button", { name: "تأكيد التحصيل" }).click();
  await page.getByRole("button", { name: "العميل التالي" }).click();
  await banner(page).getByRole("button", { name: "عرض" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "إرسال الآن" }).click();
  await expect(banner(page)).toHaveCount(0);
  const twenty = (await calls("van_collect")).filter((c) => c.body.amount === 20);
  expect(new Set(twenty.map((c) => c.body.key)).size).toBe(1);
  await page.getByRole("button", { name: "العهدة" }).click();
  await expect(page.getByText("200.00")).toBeVisible();
});

test("what Odoo refuses stays in sight, blocks nothing, and leaves only when told to", async ({ page }) => {
  await login(page);
  await openVan(page);
  await customer(page, "بقالة السلام").getByRole("button", { name: "بيع", exact: true }).click();
  await page.getByRole("searchbox", { name: "ابحث عن صنف" }).fill("شيبس حار");
  await page.getByRole("list", { name: "نتائج البحث" }).getByRole("button").click();
  await page.getByLabel("ملاحظة").fill("refuse");
  await page.getByRole("button", { name: "آجل" }).click();
  await page.getByRole("button", { name: "تأكيد البيع" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "فترة المحاسبة مقفلة." })).toBeVisible();
  const refused = page.getByRole("status").filter({ hasText: "رفضها أودو" });
  await page.getByRole("button", { name: "العميل التالي" }).click();
  await customer(page, "بقالة السلام").getByRole("button", { name: "بدون بيع" }).click();
  await page.getByRole("dialog").getByLabel("طلب العودة لاحقاً").check();
  await page.getByRole("dialog").getByRole("button", { name: "تسجيل الزيارة" }).click();
  await expect.poll(async () => (await calls("van_visit")).at(-1)!.body.result).toBe("later"); // the next one went
  // signing out says it first
  await page.getByRole("button", { name: "القائمة" }).click();
  await page.getByRole("button", { name: "تسجيل الخروج" }).last().click();
  await expect(page.getByRole("dialog", { name: "لديك عمليات لم تُرسل" })).toBeVisible();
  await page.getByRole("button", { name: "البقاء حتى تُرسل" }).click();
  await page.goto("/van");
  await refused.getByRole("button", { name: "عرض" }).click();
  await page.getByRole("button", { name: "حذف", exact: true }).click();
  await page.getByRole("button", { name: "نعم، احذفها نهائياً" }).click();
  await expect(refused).toHaveCount(0);
});

test("closing: counted, handed over with a shortage, received by the manager", async ({ page }) => {
  await login(page);
  await openVan(page);
  await page.getByRole("button", { name: "العهدة" }).click();
  await page.getByRole("button", { name: /تقفيل اليوم/ }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByText("المفروض")).toHaveCount(0); // counted before the expected amount is shown
  await dlg.getByLabel("عدّ النقدية التي معك واكتبها").fill("190");
  await expect(dlg.getByText("عجز")).toBeVisible();
  await dlg.getByRole("button", { name: /عدّ بضاعة السيارة/ }).click();
  await dlg.getByLabel("المعدود من شيبس حار").fill("0");
  await page.screenshot({ path: "e2e/shots/v7-close.png" });
  await dlg.getByRole("button", { name: "إرسال التقفيل" }).click();
  await expect(page.getByText("بانتظار استلام المكتب")).toBeVisible();
  await page.goto("/vans");
  const box = page.getByRole("region", { name: "تقفيلات بانتظار الاستلام" });
  await expect(box).toContainText("عجز");
  await expect(box).toContainText("1 صنف مختلف");
  await expect(box.getByRole("button", { name: "استلمت النقدية" })).toBeDisabled();
  await box.getByLabel("النقدية تدخل خزينة").selectOption({ label: "الخزينة الرئيسية" });
  await box.getByRole("button", { name: "استلمت النقدية" }).click();
  await expect(page.getByText("استُلمت العهدة.")).toBeVisible();
  await expect(box).toHaveCount(0);
  await expect(page.getByRole("article").filter({ hasText: "سيارة ١" })).toContainText("10.00"); // the shortage is still his
});

test("a count survives the network and the tab: queued, restored, sent, shown as saved", async ({ page, context }) => {
  await login(page);
  await page.goto("/orders/new");
  await page.getByPlaceholder(/ابحث عن عميل/).fill("النور");
  await page.getByRole("option", { name: /شركة النور/ }).click();
  await page.getByPlaceholder(/ابحث عن صنف/).fill("شيبس حار");
  await page.getByRole("option", { name: /شيبس حار/ }).click();
  await page.locator("select").filter({ hasText: "المخزن الرئيسي" }).selectOption({ label: "المخزن الرئيسي" });
  await page.getByRole("button", { name: /إنشاء الأمر/ }).click();
  await page.waitForURL(/\/orders\/\d+$/);
  await page.getByRole("button", { name: /تأكيد الأمر/ }).first().click();
  const sure = page.getByRole("dialog").getByRole("button", { name: /تأكيد|نعم/ });
  if (await sure.isVisible().catch(() => false)) await sure.click();
  await page.getByRole("button", { name: /تجهيز التسليم/ }).click();
  await page.waitForURL(/\/warehouse\/\d+$/).catch(async () => { await page.getByRole("link", { name: /OUT/ }).first().click(); });
  await expect(page.getByRole("spinbutton", { name: "كمية شيبس حار" })).toHaveValue("0");
  const path = new URL(page.url()).pathname;
  await expect.poll(() => page.evaluate(async (p) => !!(await caches.match(p)), path)).toBe(true);

  await page.getByRole("spinbutton", { name: "كمية شيبس حار" }).fill("1");
  await page.waitForTimeout(400);
  page.once("dialog", (d) => void d.accept());
  await page.reload();
  await expect(page.getByRole("spinbutton", { name: "كمية شيبس حار" })).toHaveValue("1"); // counted, not saved, still there
  await offline(context, true);
  await page.getByRole("button", { name: "حفظ الكميات" }).click();
  await expect(page.getByText("محفوظة على الجهاز، بانتظار الإرسال")).toBeVisible();
  await page.goto(path); // closed and opened again without a network
  await expect(page.getByRole("spinbutton", { name: "كمية شيبس حار" })).toHaveValue("1");
  await expect(banner(page)).toBeVisible();
  const before = (await calls("picking_save")).length;
  await offline(context, false);
  await expect(banner(page)).toHaveCount(0, { timeout: 15_000 });
  expect((await calls("picking_save")).length).toBe(before + 1);
  await expect(page.getByText("بانتظار الإرسال")).toHaveCount(0);
  await expect(page.getByText("تعديلات غير محفوظة")).toHaveCount(0);
  await expect(page.getByRole("spinbutton", { name: "كمية شيبس حار" })).toHaveValue("1");
});

test("signing out leaves nothing to read on the device", async ({ page, context }) => {
  await login(page);
  await openVan(page);
  await page.getByRole("button", { name: "القائمة" }).click();
  await page.getByRole("button", { name: "تسجيل الخروج" }).last().click();
  await page.waitForURL("/login");
  expect(await page.evaluate(() => caches.has("pages-v1"))).toBe(false);
  await offline(context, true);
  await page.goto("/van").catch(() => {});
  await expect(page.getByText("لا يوجد اتصال بالإنترنت")).toBeVisible();
  await offline(context, false);
  // the device's road is not a way around permissions
  await login(page, "sara", "sara-pass-123");
  await page.goto("/van");
  await expect(page).toHaveURL(/forbidden/);
  const res = await page.evaluate(async () => {
    const send = (user: number) => fetch("/api/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "collect", key: "12345678-x", at: new Date().toISOString(), user, payload: { partner_id: 10, amount: 5 } }) });
    const own = await send(2);
    return { other: (await send(1)).status, own: own.status === 200 ? ((await own.json()) as { code?: string }).code : own.status, pack: ((await (await fetch("/api/van/pack")).json()) as { code?: string }).code };
  });
  expect(res).toEqual({ other: 401, own: "forbidden", pack: "forbidden" });
});
