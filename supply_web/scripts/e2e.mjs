// Runs the end-to-end specs in groups at the same time (needs `npm run build` first):  node scripts/e2e.mjs [word of the groups to run]
import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync } from "node:fs";

const GROUPS = [
  ["app.spec", "lang.spec", "scan-engine.spec"],
  ["v2.spec", "v3-advance.spec", "dashboard.spec"],
  ["responsive.spec", "--grep", "phone|seed"],
  ["responsive.spec", "--grep", "tablet|seed"],
  ["responsive.spec", "--grep", "laptop|desktop|seed"],
  ["responsive.spec", "--grep", "ultrawide|seed"],
  ["v4.spec", "camera.spec", "odoo-status.spec", "pwa.spec"],
  ["v5.spec"],
];
mkdirSync("e2e/.results", { recursive: true });
const run = (specs, slot) => new Promise((done) => {
  let out = "";
  const p = spawn("npx", ["playwright", "test", ...specs], { env: { ...process.env, E2E_SLOT: String(slot) } });
  p.stdout.on("data", (d) => (out += d));
  p.stderr.on("data", (d) => (out += d));
  p.on("close", (code) => { writeFileSync(`e2e/.results-${slot}.log`, out); done({ specs, code, out }); });
});
const only = process.argv[2];
const results = await Promise.all(GROUPS.map((g, slot) => (!only || g.join(" ").includes(only) ? run(g, slot) : null)).filter(Boolean));
for (const { specs, code, out } of results) {
  console.log(`\n== ${specs.join(" ")} → ${code === 0 ? "ok" : "FAILED"}`);
  console.log(code === 0 ? out.split("\n").filter((l) => /\d+ (passed|skipped|flaky)/.test(l)).join("\n") : out.slice(-9000));
}
process.exit(results.some((r) => r.code) ? 1 : 0);
