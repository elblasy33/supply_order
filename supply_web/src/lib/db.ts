import "server-only";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { ALL_PERMISSIONS, DEFAULT_ROLES } from "./permissions";

/** The app's own small database (users, roles, audit). Everything about orders stays in Odoo. */
type DatabaseSync = DatabaseSyncType;
// Loaded at run time: the bundler must not try to resolve a Node built-in.
const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
const g = globalThis as unknown as { __supplyDb?: DatabaseSync };

function open(): DatabaseSync {
  const dir = path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR ?? "./data");
  mkdirSync(dir, { recursive: true });
  const db = new Sqlite(path.join(dir, "app.db"));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      permissions TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role_id INTEGER NOT NULL REFERENCES roles(id),
      active INTEGER NOT NULL DEFAULT 1,
      odoo_ext_id INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      user_id INTEGER,
      action TEXT NOT NULL,
      detail TEXT
    );
    CREATE TABLE IF NOT EXISTS login_failures (key TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS login_failures_key ON login_failures (key, at);
  `);
  const count = db.prepare("SELECT COUNT(*) AS n FROM roles").get() as { n: number };
  if (count.n === 0) {
    const ins = db.prepare("INSERT INTO roles (name, permissions) VALUES (?, ?)");
    for (const r of DEFAULT_ROLES) ins.run(r.name, JSON.stringify(r.permissions));
  }
  migrate(db);
  return db;
}

/**
 * New permissions reach databases created by an older version once: they are added to the roles that
 * should have them (and to the system administrator, who has everything). Edited roles keep their edits.
 */
function migrate(db: DatabaseSync) {
  const columns = (db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
  if (!columns.includes("session_epoch")) db.exec("ALTER TABLE users ADD COLUMN session_epoch INTEGER NOT NULL DEFAULT 0");
  const done = (key: string) => db.prepare("SELECT 1 FROM settings WHERE key = ?").get(key) !== undefined;
  const mark = (key: string) => db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, '1')").run(key);
  const grant = (roleName: string, perms: string[]) => {
    const row = db.prepare("SELECT id, permissions FROM roles WHERE name = ?").get(roleName) as { id: number; permissions: string } | undefined;
    if (!row) return;
    const merged = [...new Set([...(JSON.parse(row.permissions) as string[]), ...perms])];
    db.prepare("UPDATE roles SET permissions = ? WHERE id = ?").run(JSON.stringify(merged), row.id);
  };
  if (!done("migrated.warehouse.v1")) {
    const wh = ["warehouse.view", "warehouse.process", "warehouse.validate", "warehouse.return", "warehouse.cancel"];
    grant("مدير النظام", ALL_PERMISSIONS);
    grant("مدير توريد", wh);
    grant("أمين مخزن", wh);
    for (const r of ["مندوب مبيعات", "محاسب"]) grant(r, ["warehouse.view"]);
    mark("migrated.warehouse.v1");
  }
  if (!done("migrated.cash.v1")) {
    const cash = ["cash.view", "cash.receive", "cash.pay", "cash.transfer", "expenses.create"];
    for (const r of ["مدير النظام", "مدير توريد", "محاسب"]) grant(r, cash);
    mark("migrated.cash.v1");
  }
  if (!done("migrated.ledger.v1")) {
    for (const r of ["مدير النظام", "مدير توريد", "محاسب"]) grant(r, ["accounting.ledger"]);
    mark("migrated.ledger.v1");
  }
  if (!done("migrated.v2.prices")) {
    // prices were always visible before: keep it that way for every existing role (they can be removed later)
    const rows = db.prepare("SELECT name FROM roles").all() as { name: string }[];
    for (const r of rows) grant(r.name, ["prices.sale", "prices.cost"]);
    grant("مدير النظام", ALL_PERMISSIONS);
    grant("مدير توريد", ["orders.taxes", "orders.return", "warehouse.transfer", "invoices.view"]);
    grant("مندوب مبيعات", ["orders.taxes"]);
    grant("أمين مخزن", ["warehouse.transfer", "orders.return"]);
    grant("محاسب", ["invoices.view"]);
    mark("migrated.v2.prices");
  }
  if (!done("migrated.v2.trade")) {
    const all = ["sales.view", "sales.edit", "sales.confirm", "sales.cancel", "sales.invoice", "sales.return",
      "purchases.view", "purchases.edit", "purchases.confirm", "purchases.cancel", "purchases.invoice", "purchases.return"];
    grant("مدير النظام", all);
    grant("مدير توريد", all);
    grant("مندوب مبيعات", ["sales.view", "sales.edit", "sales.confirm", "sales.cancel", "purchases.view", "purchases.edit", "purchases.confirm"]);
    grant("أمين مخزن", ["sales.view", "purchases.view", "sales.return", "purchases.return"]);
    grant("محاسب", ["sales.view", "purchases.view", "sales.invoice", "purchases.invoice"]);
    mark("migrated.v2.trade");
  }
  if (!done("migrated.v3.advance")) {
    // validating posts an invoice (and maybe a payment): managers only, until the administrator grants it to others
    const all = ["view", "edit", "validate", "cancel"].flatMap((p) => [`predelivery.${p}`, `prereceipt.${p}`]);
    grant("مدير النظام", all);
    grant("مدير توريد", all);
    mark("migrated.v3.advance");
  }
  if (!done("migrated.v43.partners")) {
    grant("مدير النظام", ["partners.view", "partners.edit"]);
    grant("مدير توريد", ["partners.view", "partners.edit"]);
    grant("محاسب", ["partners.view", "partners.edit"]);
    grant("مندوب مبيعات", ["partners.view"]);
    mark("migrated.v43.partners");
  }
  if (!done("migrated.v44.van")) {
    for (const r of ["مدير النظام", "مدير توريد"]) grant(r, ["van.use", "van.price", "van.manage"]);
    grant("مندوب مبيعات", ["van.use"]);
    mark("migrated.v44.van");
  }
  if (!done("migrated.v45.advance_prices")) {
    // whoever saw these prices until now goes on seeing them; the administrator takes them away where needed
    for (const r of db.prepare("SELECT name, permissions FROM roles").all() as { name: string; permissions: string }[]) {
      const has = new Set(JSON.parse(r.permissions) as string[]);
      const add = [["predelivery", "prices.sale"], ["prereceipt", "prices.cost"]]
        .filter(([doc, price]) => has.has(`${doc}.view`) && has.has(price)).map(([doc]) => `${doc}.prices`);
      if (add.length) grant(r.name, add);
    }
    mark("migrated.v45.advance_prices");
  }
  if (!done("migrated.v47.owners")) {
    // whoever moves money between the treasuries may move it to the owners' accounts, until the administrator says otherwise
    for (const r of db.prepare("SELECT name, permissions FROM roles").all() as { name: string; permissions: string }[])
      if ((JSON.parse(r.permissions) as string[]).includes("cash.transfer")) grant(r.name, ["owners.view", "owners.transfer"]);
    mark("migrated.v47.owners");
  }
  if (!done("migrated.v50.returns")) {
    // the storekeeper records, the accountant also validates, only a manager cancels
    const both = (...what: string[]) => what.flatMap((p) => [`salesreturn.${p}`, `purchasereturn.${p}`]);
    for (const r of ["مدير النظام", "مدير توريد"]) grant(r, both("view", "edit", "validate", "cancel"));
    grant("محاسب", both("view", "edit", "validate"));
    grant("أمين مخزن", both("view", "edit"));
    mark("migrated.v50.returns");
  }
  if (!done("migrated.v51.approve")) {
    // validating always posted until now: nothing changes for anybody until the administrator takes it away
    for (const r of db.prepare("SELECT name FROM roles").all() as { name: string }[]) grant(r.name, ["documents.approve"]);
    mark("migrated.v51.approve");
  }
}

export function db(): DatabaseSync {
  return (g.__supplyDb ??= open());
}

export type RoleRow = { id: number; name: string; permissions: string[] };
export type UserRow = {
  id: number;
  username: string;
  name: string;
  password_hash: string;
  role_id: number;
  active: number;
  odoo_ext_id: number | null;
  created_at: string;
};

export function listRoles(): RoleRow[] {
  const rows = db().prepare("SELECT id, name, permissions FROM roles ORDER BY id").all() as {
    id: number; name: string; permissions: string;
  }[];
  return rows.map((r) => ({ ...r, permissions: JSON.parse(r.permissions) as string[] }));
}

export function audit(userId: number | null, action: string, detail?: unknown) {
  db()
    .prepare("INSERT INTO audit (user_id, action, detail) VALUES (?, ?, ?)")
    .run(userId, action, detail === undefined ? null : JSON.stringify(detail));
}
