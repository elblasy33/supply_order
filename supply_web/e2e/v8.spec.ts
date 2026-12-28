import { expect, test, type Page } from "@playwright/test";

const MOCK = process.env.E2E_MOCK!;
async function login(page: Page, username = "admin", password = "secret-pass-1") {
  await page.goto("/login");
  await page.getByLabel("اسم المستخدم").fill(username);
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "دخول" }).click();
  await page.waitForURL((u) => u.pathname !== "/login");
}
const calls = async (method: string) => ((await (await fetch(`${MOCK}/__calls`, { headers: { Authorization: "Bearer test-key" } })).json()) as { method: string; body: Record<string, unknown> }[]).filter((c) => c.method === method);

test("money goes from a treasury to a partner's account and back", async ({ page }) => {
  await login(page);
  await page.goto("/owners");
  const first = page.getByRole("region", { name: "الشريك الأول" });
  await expect(page.getByRole("region")).toHaveCount(2);
  await first.getByRole("button", { name: "تحويل من خزينة للشريك" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("spinbutton").fill("999999");
  await dialog.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByText(/رصيد الخزينة الرئيسية هو .* فقط/).first()).toBeVisible(); // more than the drawer has
  await dialog.getByRole("spinbutton").fill("300");
  await dialog.getByLabel("البيان (اختياري)").fill("مسحوبات شخصية");
  await dialog.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByRole("heading", { name: "سحب شريك" })).toBeVisible(); // the receipt
  await expect(page.getByText("رصيد الحساب الجاري (له)")).toBeVisible();
  expect((await calls("owner_transfer")).at(-1)!.body).toMatchObject({ account_id: 57, journal_id: 21, direction: "out", amount: 300, ref: "مسحوبات شخصية" });

  await page.goto("/owners");
  await expect(first.getByText("عليه للشركة (سحب أكثر مما أودع)")).toBeVisible();
  await first.getByRole("button", { name: "إيداع من الشريك" }).click();
  await dialog.getByRole("spinbutton").fill("500");
  await dialog.getByRole("button", { name: "حفظ" }).click();
  await expect(page.getByRole("heading", { name: "إيداع من شريك" })).toBeVisible();
  await page.goto("/owners/57");
  await expect(page.getByRole("cell", { name: "مسحوبات شخصية" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "200.00", exact: true })).toBeVisible(); // 500 in, 300 out
  await page.goto("/cash?kind=owner");
  await expect(page.getByRole("cell", { name: "جاري شريك" })).toHaveCount(2);
});

test("expenses made in Odoo and in the portal are one list", async ({ page }) => {
  await login(page);
  await page.goto("/expenses");
  const odoo = page.getByRole("row", { name: /سحب من المرتب/ });
  await expect(odoo).toContainText("سامي السائق");
  await expect(odoo).toContainText("أودو");
  await page.getByLabel("بند المصروف").selectOption({ label: "وقود" });
  await page.getByRole("spinbutton").fill("60");
  await page.getByRole("button", { name: "تسجيل المصروف" }).click();
  const mine = page.getByRole("row", { name: /وقود/ });
  await expect(mine).toContainText("البورتال");
  await page.goto("/expenses?source=odoo");
  await expect(odoo).toBeVisible();
  await expect(mine).toHaveCount(0);
  await page.goto("/expenses?q=سامي");
  await expect(odoo).toBeVisible();
  await expect(mine).toHaveCount(0);
});

test("a transfer names its order and its supply order", async ({ page }) => {
  await fetch(`${MOCK}/json/2/supply.api/order_action`, { method: "POST", headers: { Authorization: "Bearer test-key", "content-type": "application/json" },
    body: JSON.stringify({ id: 101, action: "prepare_transfer", idempotency_key: "v8-prepare" }) });
  await login(page);
  await page.goto("/warehouse?state=all");
  const row = page.getByRole("row", { name: /S00501|P00601/ }).first();
  await expect(row).toContainText(/SUP\//);
  await row.getByRole("link").first().click();
  await expect(page.getByRole("link", { name: /S00501|P00601/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /SUP\// })).toBeVisible();
});

test("who does not handle money sees neither the page nor its link", async ({ page }) => {
  await login(page, "sara", "sara-pass-123");
  await expect(page.getByRole("link", { name: "حسابات الشركاء" })).toHaveCount(0);
  await page.goto("/owners");
  await expect(page).toHaveURL(/forbidden/);
  await page.goto("/owners/57");
  await expect(page).toHaveURL(/forbidden/);
});

test("closing goods not invoiced warns, and a closed order is reopened with a reason", async ({ page }) => {
  const api = async (method: string, body: object) => (await (await fetch(`${MOCK}/json/2/supply.api/${method}`, { method: "POST",
    headers: { Authorization: "Bearer test-key", "content-type": "application/json" }, body: JSON.stringify(body) })).json()).data;
  const made = await api("order_create", { partner_id: 10, order_type: "sale", warehouse_id: 1, lines: [{ product_id: 1, qty_requested: 5, price_unit: 10 }] });
  await api("order_action", { id: made.id, action: "confirm" });
  const sent = await api("order_action", { id: made.id, action: "prepare_transfer" });
  const picking = await api("picking_read", { id: sent.created.id });
  await api("picking_save", { id: picking.id, lines: picking.moves.map((m: { id: number; demand: number }) => ({ move_id: m.id, quantity: m.demand, picked: true })) });
  await api("picking_validate", { id: picking.id, backorder: false });

  await login(page);
  await page.goto(`/orders/${made.id}`);
  const dialog = page.getByRole("dialog");
  const close = page.locator("button.btn-secondary").filter({ hasText: /^\s*إغلاق\s*$/ }); // toasts have a button of this name too
  await close.click();
  await expect(dialog.getByRole("alert")).toContainText("لم تُفوتر بعد");
  await expect(dialog.getByRole("alert")).toContainText("50.00");
  await dialog.getByRole("button", { name: "تراجع" }).click();
  await expect(page.getByRole("button", { name: "إنشاء فاتورة من الفعلي" })).toBeVisible(); // nothing closed
  await close.click();
  await dialog.getByRole("button", { name: "إغلاق بدون فوترة" }).click();
  await expect(page.getByRole("button", { name: "إنشاء فاتورة من الفعلي" })).toHaveCount(0);

  await page.getByRole("button", { name: "إعادة فتح" }).click();
  const go = dialog.getByRole("button", { name: "نعم، تابع" });
  await expect(go).toBeDisabled();
  await dialog.getByLabel("سبب إعادة الفتح").fill("لم يُفوتر");
  await go.click();
  await expect(page.getByText("السبب: لم يُفوتر")).toBeVisible();
  expect((await calls("order_action")).at(-1)!.body).toMatchObject({ id: made.id, action: "reopen", reason: "لم يُفوتر" });
  await page.getByRole("button", { name: "إنشاء فاتورة من الفعلي" }).click();
  await expect(page.getByRole("button", { name: "إنشاء فاتورة من الفعلي" })).toHaveCount(0);
  await close.click();
  await expect(dialog.getByRole("alert")).toHaveCount(0); // all invoiced: no warning
});
