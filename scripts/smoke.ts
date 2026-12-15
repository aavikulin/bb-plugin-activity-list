// Release gate for the list model, origin logic, and stored-prefs parser. Runs
// under plain Node (type stripping), without bb, so the push hook can prove
// every rule on every pushed tip. Exits non-zero on the first broken rule.
import { backfillChecks } from "./smoke/backfill.ts";
import type { SmokeCheck } from "./smoke/fixtures.ts";
import { modelChecks } from "./smoke/model.ts";
import { originChecks } from "./smoke/origin.ts";
import { prefsChecks } from "./smoke/prefs.ts";

const checks: readonly SmokeCheck[] = [
  ...modelChecks,
  ...prefsChecks,
  ...originChecks,
  ...backfillChecks,
];

let failed = 0;
for (const [name, run] of checks) {
  try {
    await run();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${name}\n${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(`${checks.length - failed}/${checks.length} smoke checks passed`);
if (failed > 0) process.exit(1);
