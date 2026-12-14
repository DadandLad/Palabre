/** @file CLI discovery: login-shell PATH (so `#!/usr/bin/env node` finds node from a GUI-launched editor), `palabre` lookup, and the minimum fork version gate. */
import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const FALLBACK_PATHS = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
const PATH_START = "__PALABRE_PATH_START__";
const PATH_END = "__PALABRE_PATH_END__";
const LOGIN_PATH_TIMEOUT_MS = 3000;

export interface ResolvedCliEnv {
  bin: string;
  env: NodeJS.ProcessEnv;
  resolvedPath: string;
}

export interface CliVersionCheck {
  ok: boolean;
  version: string | null;
  minVersion: string;
  reason?: string;
}

/** Merge PATH entries deduplicating while preserving order. */
export function mergePaths(...pathLists: Array<string | undefined>): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const list of pathLists) {
    if (!list) continue;
    for (const entry of list.split(path.delimiter)) {
      const trimmed = entry.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      parts.push(trimmed);
    }
  }
  return parts.join(path.delimiter);
}

/**
 * Resolve login shell PATH once (with 3s timeout and markers) so `#!/usr/bin/env node`
 * finds nvm/volta/Homebrew `node` even when VS Code/Cursor is launched from the GUI.
 */
export async function resolveLoginPath(baseEnv: NodeJS.ProcessEnv = process.env): Promise<string> {
  const fallback = mergePaths(baseEnv.PATH, ...FALLBACK_PATHS);
  if (process.platform === "win32") {
    return fallback;
  }

  const shell = baseEnv.SHELL || "/bin/zsh";
  try {
    const { stdout } = await execFileAsync(
      shell,
      ["-ilc", `printf '${PATH_START}%s${PATH_END}' "$PATH"`],
      { timeout: LOGIN_PATH_TIMEOUT_MS, env: baseEnv, maxBuffer: 256 * 1024 }
    );
    const startIdx = stdout.indexOf(PATH_START);
    const endIdx = stdout.indexOf(PATH_END, startIdx + PATH_START.length);
    if (startIdx >= 0 && endIdx > startIdx) {
      const loginPath = stdout.slice(startIdx + PATH_START.length, endIdx).trim();
      if (loginPath) {
        return mergePaths(loginPath, baseEnv.PATH, ...FALLBACK_PATHS);
      }
    }
  } catch {
    // Fall back gracefully when login shell times out or fails.
  }
  return fallback;
}

/** Locate an executable on a given PATH string. */
export async function findExecutableInPath(name: string, pathStr: string): Promise<string | null> {
  for (const dir of pathStr.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      await access(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // keep searching
    }
  }
  return null;
}

/** Resolve the palabre binary and merged env (never using shell: true for runs). */
export async function resolveCliEnv(
  configuredPath: string | undefined,
  cachedLoginPath?: string,
  baseEnv: NodeJS.ProcessEnv = process.env
): Promise<ResolvedCliEnv> {
  const resolvedPath = cachedLoginPath ?? (await resolveLoginPath(baseEnv));
  const env: NodeJS.ProcessEnv = { ...baseEnv, PATH: resolvedPath };

  const explicit = configuredPath?.trim();
  if (explicit) {
    return { bin: explicit, env, resolvedPath };
  }

  const found = await findExecutableInPath("palabre", resolvedPath);
  if (!found) {
    throw new Error(
      "Could not find 'palabre' in PATH. Set 'dadandlad.palabre.path' in settings or install @dadandlad/palabre."
    );
  }
  return { bin: found, env, resolvedPath };
}

/** Compare semver strings (major.minor.patch). Returns -1, 0, or 1. */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

/** Verify installed CLI version meets the minimum fork requirement. */
export async function verifyCliVersion(
  bin: string,
  env: NodeJS.ProcessEnv,
  minVersion: string
): Promise<CliVersionCheck> {
  try {
    const { stdout } = await execFileAsync(bin, ["--version"], {
      env,
      timeout: 5000,
      maxBuffer: 64 * 1024
    });
    const match = stdout.trim().match(/(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/);
    if (!match) {
      return {
        ok: false,
        version: null,
        minVersion,
        reason: `Unrecognized version output from ${bin}: ${stdout.trim()}`
      };
    }
    const version = match[1];
    if (compareSemver(version, minVersion) < 0) {
      return {
        ok: false,
        version,
        minVersion,
        reason: `Palabre CLI ${version} is older than required minimum ${minVersion}.`
      };
    }
    return { ok: true, version, minVersion };
  } catch (err) {
    return {
      ok: false,
      version: null,
      minVersion,
      reason: err instanceof Error ? err.message : String(err)
    };
  }
}
