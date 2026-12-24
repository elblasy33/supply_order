import { defineConfig } from "@playwright/test";

// scripts/e2e.mjs runs groups of specs at the same time: each slot has its own app, mock Odoo and data folder
const SLOT = Number(process.env.E2E_SLOT ?? 0);
const PORT = 3100 + SLOT;
const MOCK = 8070 + SLOT;
const DATA = SLOT ? `./.e2e-data-${SLOT}` : "./.e2e-data";
process.env.E2E_MOCK = `http://localhost:${MOCK}`;

export default defineConfig({
  testDir: "./e2e",
  // app.spec.ts creates the administrator first and the other specs follow; a slot without it is seeded
  projects: SLOT
    ? [{ name: "seed", testMatch: /seed\.ts/ }, { name: "main", testMatch: /.*\.spec\.ts/, dependencies: ["seed"] }]
    : [{ name: "main", testMatch: /.*\.spec\.ts/ }],
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  outputDir: `./e2e/.results${SLOT ? `/${SLOT}` : ""}`,
  use: { baseURL: `http://localhost:${PORT}`, channel: "chrome", locale: "ar-EG", viewport: { width: 1360, height: 860 } },
  webServer: [
    { command: "node e2e/mock-odoo.mjs", port: MOCK, reuseExistingServer: false, env: { MOCK_PORT: String(MOCK) } },
    {
      command: `rm -rf ${DATA} && npx next start -p ${PORT}`,
      port: PORT,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ODOO_URL: `http://localhost:${MOCK}`,
        ODOO_API_KEY: "test-key",
        SESSION_SECRET: "e2e-secret-e2e-secret-e2e-secret-123456",
        DATA_DIR: DATA,
        PUBLIC_URL: "https://supply.example.test", // localhost itself is never redirected
      },
    },
  ],
});
