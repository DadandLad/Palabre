/** @file Doctor checks for the extension: CLI version, `sessions --json` support, and `.palabre/sessions/` in the repo-local Git exclude (never `.gitignore`, never all of `.palabre/`). */
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { verifyCliVersion, type CliVersionCheck } from "./env";

const execFileAsync = promisify(execFile);

export const SESSIONS_EXCLUDE_ENTRY = ".palabre/sessions/";

export interface GitExcludeStatus {
  inGitRepo: boolean;
  excludeFile: string | null;
  sessionsExcluded: boolean;
}

export interface DoctorReport {
  cliBin: string;
  versionCheck: CliVersionCheck;
  sessionsSupported: boolean;
  gitExclude: GitExcludeStatus;
  upstreamExtensionWarning?: string;
}

/**
 * Resolve `.git/info/exclude` via `git rev-parse --git-path info/exclude`
 * so git worktrees (where `.git` is a file) work cleanly.
 * Checks specifically for `.palabre/sessions/` (never `.palabre/`, since plan files may be committed).
 */
export async function checkSessionsGitExclude(cwd: string): Promise<GitExcludeStatus> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["rev-parse", "--git-path", "info/exclude"],
      { cwd, timeout: 5000 }
    );
    const relOrAbs = stdout.trim();
    if (!relOrAbs) {
      return { inGitRepo: false, excludeFile: null, sessionsExcluded: false };
    }
    const excludeFile = path.isAbsolute(relOrAbs) ? relOrAbs : path.resolve(cwd, relOrAbs);
    let content = "";
    try {
      content = await readFile(excludeFile, "utf8");
    } catch {
      content = "";
    }
    const lines = content.split(/\r?\n/).map((l) => l.trim());
    const sessionsExcluded = lines.some(
      (line) => line === SESSIONS_EXCLUDE_ENTRY || line === ".palabre/sessions"
    );
    return { inGitRepo: true, excludeFile, sessionsExcluded };
  } catch {
    return { inGitRepo: false, excludeFile: null, sessionsExcluded: false };
  }
}

/** Append `.palabre/sessions/` to the worktree/repo's local `info/exclude` without touching tracked `.gitignore`. */
export async function addSessionsToGitExclude(cwd: string): Promise<string> {
  const status = await checkSessionsGitExclude(cwd);
  if (!status.inGitRepo || !status.excludeFile) {
    throw new Error("Workspace is not inside a Git repository.");
  }
  if (status.sessionsExcluded) {
    return status.excludeFile;
  }
  await mkdir(path.dirname(status.excludeFile), { recursive: true });
  let existing = "";
  try {
    existing = await readFile(status.excludeFile, "utf8");
  } catch {
    existing = "";
  }
  const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  await writeFile(status.excludeFile, `${existing}${prefix}${SESSIONS_EXCLUDE_ENTRY}\n`, "utf8");
  return status.excludeFile;
}

/** Run Palabre Doctor checks: CLI version, sessions subcommand support, and git exclude hygiene. */
export async function runDoctorChecks(
  cwd: string,
  bin: string,
  env: NodeJS.ProcessEnv,
  minVersion: string
): Promise<DoctorReport> {
  const versionCheck = await verifyCliVersion(bin, env, minVersion);
  let sessionsSupported = false;
  if (versionCheck.ok) {
    try {
      const { stdout } = await execFileAsync(bin, ["sessions", "--json", "--limit", "1"], {
        cwd,
        env,
        timeout: 5000
      });
      const parsed = JSON.parse(stdout.trim()) as { v?: number; sessions?: unknown };
      sessionsSupported = parsed.v === 1 && Array.isArray(parsed.sessions);
    } catch {
      sessionsSupported = false;
    }
  }
  const gitExclude = await checkSessionsGitExclude(cwd);
  return {
    cliBin: bin,
    versionCheck,
    sessionsSupported,
    gitExclude
  };
}
