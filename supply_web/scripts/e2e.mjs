// Runs the end-to-end specs in groups at the same time (needs `npm run build` first):  node scripts/e2e.mjs [word of the groups to run]
import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { writeFileSync, mkdirSync } from "node:fs";

const GROUPS = [
  ["app.spec", "lang.spec", "scan-engine.spec"],
  ["v2.spec", "v3-advance.spec", "dashboard.spec"],
  ["responsive.spec", "--grep", "phone-small|seed"],
  ["responsive.spec", "--grep", "at phone |seed"],
  ["responsive.spec", "--grep", "at tablet |seed"],
  ["responsive.spec", "--grep", "tablet-wide|seed"],
  ["responsive.spec", "--grep", "laptop|desktop|seed"],
  ["responsive.spec", "--grep", "ultrawide|seed"],
  ["v4.spec", "camera.spec", "odoo-status.spec", "pwa.spec"],
  ["v5.spec"],
  ["v6.spec"],
  ["v7.spec"],
  ["v8.spec"],
  ["v9.spec"],
  ["v10.spec"],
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
// each group starts its own app, mock and browser: more than this at once and the timing tests fail for want of CPU
const AT_ONCE = Number(process.env.E2E_JOBS) || Math.max(2, Math.min(7, Math.floor(availableParallelism() / 2)));
const queue = GROUPS.map((g, slot) => [g, slot]).filter(([g]) => !only || g.join(" ").includes(only));
const results = [];
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let next; (next = queue.shift()); ) results.push(await run(...next));
}));
for (const { specs, code, out } of results) {
  console.log(`\n== ${specs.join(" ")} → ${code === 0 ? "ok" : "FAILED"}`);
  console.log(code === 0 ? out.split("\n").filter((l) => /\d+ (passed|skipped|flaky)/.test(l)).join("\n") : out.slice(-9000));
}
process.exit(results.some((r) => r.code) ? 1 : 0);
