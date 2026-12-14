/** @file Package name/version and npm URLs derived from package.json; never hard-code upstream `palabre`. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** CLI binary name kept stable after the scoped npm rename. */
export const CLI_BIN_NAME = "palabre";

/** Identity fields read from the adjacent package.json. */
export interface PackageIdentity {
  name: string;
  version: string;
}

let cachedIdentity: PackageIdentity | undefined;

/** Absolute path to package.json next to the compiled or source package root. */
export function packageJsonPath(fromUrl = import.meta.url): string {
  return path.resolve(path.dirname(fileURLToPath(fromUrl)), "..", "package.json");
}

/**
 * Reads name and version once from package.json.
 * Falls back only when the manifest is missing or incomplete so diagnostics still run.
 */
export function getPackageIdentity(fromUrl = import.meta.url): PackageIdentity {
  if (cachedIdentity) {
    return cachedIdentity;
  }

  try {
    const raw = readFileSync(packageJsonPath(fromUrl), "utf8");
    const parsed = JSON.parse(raw) as { name?: unknown; version?: unknown };
    if (typeof parsed.name === "string" && parsed.name.length > 0 && typeof parsed.version === "string" && parsed.version.length > 0) {
      cachedIdentity = { name: parsed.name, version: parsed.version };
      return cachedIdentity;
    }
  } catch {
    // Incomplete installs must not crash version or update diagnostics.
  }

  return { name: "@dadandlad/palabre", version: "0.0.0" };
}

/** Clears the cached identity (tests only). */
export function resetPackageIdentityCache(): void {
  cachedIdentity = undefined;
}

/** True when `name` matches this package's declared npm identity. */
export function isThisPackageName(name: unknown, expectedName = getPackageIdentity().name): boolean {
  return typeof name === "string" && name === expectedName;
}

/**
 * npm registry URL for the package's `latest` dist-tag.
 * Scoped names use the encoded form (`@scope%2Fname`).
 */
export function npmLatestUrl(packageName = getPackageIdentity().name): string {
  return `https://registry.npmjs.org/${encodeNpmPackagePath(packageName)}/latest`;
}

/** Install spec for package managers (`@scope/name@version` or `@scope/name@latest`). */
export function npmInstallSpec(packageName: string, version?: string): string {
  return `${packageName}@${version ?? "latest"}`;
}

/**
 * Directory name under a global `node_modules` root.
 * Scoped packages live at `@scope/name` as a single path segment under node_modules.
 */
export function globalPackageDirName(packageName = getPackageIdentity().name): string {
  return packageName;
}

function encodeNpmPackagePath(packageName: string): string {
  if (packageName.startsWith("@")) {
    const slash = packageName.indexOf("/");
    if (slash > 0) {
      return `${packageName.slice(0, slash)}%2F${packageName.slice(slash + 1)}`;
    }
  }
  return packageName;
}
