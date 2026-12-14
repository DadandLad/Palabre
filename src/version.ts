/** @file Local package version and latest published npm version for `--version` and the TUI update notice. */
import { readFile } from "node:fs/promises";
import {
  getPackageIdentity,
  isThisPackageName,
  npmLatestUrl,
  packageJsonPath
} from "./packageIdentity.js";
import { readBoundedJson } from "./http.js";

/** Reads the version from package.json adjacent to the compiled bundle. */
export async function getPackageVersion(): Promise<string> {
  try {
    const raw = await readFile(packageJsonPath(), "utf8");
    const packageJson = JSON.parse(raw) as { name?: string; version?: string };
    if (isThisPackageName(packageJson.name) && packageJson.version) {
      return packageJson.version;
    }
  } catch {
    // An incomplete install must not block writing a report.
  }

  return getPackageIdentity().version;
}

/** Compares two simple `major.minor.patch` semver versions. */
export function compareSemver(left: string, right: string): number {
  const a = parseSemverParts(left);
  const b = parseSemverParts(right);

  for (let index = 0; index < 3; index += 1) {
    const diff = a[index] - b[index];
    if (diff !== 0) {
      return diff;
    }
  }

  return 0;
}

/**
 * Reads the latest published version from npm with a 1 MiB cap.
 * Returns `undefined` when the read fails or the fork has not published yet.
 */
export async function getLatestPackageVersion(timeoutMs = 1_500): Promise<string | undefined> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(npmLatestUrl(), {
      signal: controller.signal,
      headers: {
        accept: "application/json"
      }
    });

    if (!response.ok) {
      return undefined;
    }

    const data = await readBoundedJson<{ version?: unknown }>(response, 1024 * 1024);
    return typeof data.version === "string" ? data.version : undefined;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timeout);
  }
}

function parseSemverParts(value: string): [number, number, number] {
  const match = value.match(/(\d+)\.(\d+)\.(\d+)/);
  return [
    Number(match?.[1] ?? 0),
    Number(match?.[2] ?? 0),
    Number(match?.[3] ?? 0)
  ];
}
