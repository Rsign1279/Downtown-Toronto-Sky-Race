// Run after npm run build. A launch failure or unrelated nonzero exit is not proof.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = await mkdtemp(join(tmpdir(), "perf-limit-"));
try {
  const budgets = join(dir, "strict.json");
  await writeFile(budgets, JSON.stringify({ "crowd.enabled": { calls: 0 } }));
  const script = fileURLToPath(new URL("./perf-features.mjs", import.meta.url));
  const run = spawnSync(process.execPath, [script, "--feature", "crowd.enabled", "--reuse",
    "--samples", "3", "--warmup", "3", "--budgets", budgets], { encoding: "utf8" });
  if (run.error) throw run.error;
  process.stdout.write(run.stdout);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /high stationary crowd\.enabled calls measured [1-9]\d*, limit 0/);
  console.log("Confirmed exit 1 for the zero-call crowd budget.");
} finally {
  await rm(dir, { recursive: true, force: true });
}
