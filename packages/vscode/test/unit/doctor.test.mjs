import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  addSessionsToGitExclude,
  checkSessionsGitExclude,
  runDoctorChecks,
  SESSIONS_EXCLUDE_ENTRY
} from "../../dist/doctor.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fakeBin = path.resolve(__dirname, "../fake-palabre.mjs");
chmodSync(fakeBin, 0o755);

test("doctor checks and adds .palabre/sessions/ in both normal repo and git worktree", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "pal-ext-doctor-"));
  const repoDir = path.join(root, "repo");
  const worktreeDir = path.join(root, "wt");
  try {
    execFileSync("git", ["init", "-b", "main", repoDir], { stdio: "ignore" });
    execFileSync("git", ["-C", repoDir, "config", "user.email", "test@example.com"], { stdio: "ignore" });
    execFileSync("git", ["-C", repoDir, "config", "user.name", "Test"], { stdio: "ignore" });
    writeFileSync(path.join(repoDir, "README.md"), "# test\n", "utf8");
    execFileSync("git", ["-C", repoDir, "add", "README.md"], { stdio: "ignore" });
    execFileSync("git", ["-C", repoDir, "commit", "-m", "init"], { stdio: "ignore" });
    execFileSync("git", ["-C", repoDir, "worktree", "add", worktreeDir, "-b", "wt-branch"], { stdio: "ignore" });

    // Check worktree where .git is a file, not a directory!
    const before = await checkSessionsGitExclude(worktreeDir);
    assert.equal(before.inGitRepo, true);
    assert.equal(before.sessionsExcluded, false);

    const excludePath = await addSessionsToGitExclude(worktreeDir);
    const content = readFileSync(excludePath, "utf8");
    assert.ok(content.includes(SESSIONS_EXCLUDE_ENTRY));
    // Must NEVER exclude all of .palabre/ (plan files are committed)
    assert.ok(!content.split(/\r?\n/).some((l) => l.trim() === ".palabre/"));

    const after = await checkSessionsGitExclude(worktreeDir);
    assert.equal(after.sessionsExcluded, true);

    const report = await runDoctorChecks(worktreeDir, fakeBin, process.env, "0.24.0");
    assert.equal(report.versionCheck.ok, true);
    assert.equal(report.sessionsSupported, true);
    assert.equal(report.gitExclude.sessionsExcluded, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
