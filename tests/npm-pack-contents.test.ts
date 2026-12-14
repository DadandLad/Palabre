/** @file The npm package ships the CLI only: the `packages/vscode/` extension never lands in the tarball. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

/** Walks up from this compiled test to the repo root (the folder holding `pnpm-lock.yaml`). */
function findRepoRoot(start: string): string | null {
  let dir = start;
  for (;;) {
    if (existsSync(path.join(dir, "pnpm-lock.yaml")) && existsSync(path.join(dir, "packages", "vscode"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

test("npm pack excludes packages/vscode", (t) => {
  const root = findRepoRoot(path.dirname(fileURLToPath(import.meta.url)));
  if (!root) {
    t.skip("repo root with packages/vscode not found");
    return;
  }
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npm, ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: root,
    encoding: "utf8",
    shell: process.platform === "win32"
  });
  if (result.error) {
    t.skip(`npm not available: ${result.error.message}`);
    return;
  }
  assert.equal(result.status, 0, result.stderr);
  const [pack] = JSON.parse(result.stdout) as Array<{ files: Array<{ path: string }> }>;
  assert.ok(pack && pack.files.length > 0, "npm pack listed no files");
  const leaked = pack.files.map((f) => f.path).filter((p) => p.startsWith("packages/"));
  assert.deepEqual(leaked, []);
  assert.ok(pack.files.some((f) => f.path === "package.json"));
});
