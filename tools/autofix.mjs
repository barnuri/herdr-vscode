// Deterministic auto-fix: oxlint --fix on our own code, then lint and typecheck must be clean.
// See docs/autofix.md. Run: node tools/autofix.mjs
import { spawnSync } from "node:child_process";

const run = (label, cmd, args) => {
  const r = spawnSync(cmd, args, { stdio: "inherit" });
  console.log(`${r.status === 0 ? "ok  " : "FAIL"} ${label}`);
  return r.status === 0;
};

const steps = [
  ["oxlint --fix", "npx", ["oxlint", "--fix", "shared", "tools", "tests"]],
  ["lint", "npx", ["oxlint", "shared", "tools", "tests"]],
  ["typecheck", "npx", ["tsc", "-p", "shared/jsconfig.json"]],
];
let ok = true;
for (const [label, cmd, args] of steps) ok = run(label, cmd, args) && ok;
process.exit(ok ? 0 : 1);
