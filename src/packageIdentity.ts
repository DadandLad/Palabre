/** @file Package name/version and project URLs derived from package.json; never hard-code upstream `palabre`. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** CLI binary name kept stable after the scoped npm rename. */
export const CLI_BIN_NAME = "palabre";

/** Fallback repo when package.json metadata is incomplete. */
const FALLBACK_REPO = "https://github.com/DadandLad/Palabre";

/** Identity fields read from the adjacent package.json. */
export interface PackageIdentity {
  name: string;
  version: string;
  /** Canonical GitHub repository home (no .git suffix). */
  repositoryUrl: string;
  /** Issues tracker URL. */
  issuesUrl: string;
}

/** Repo / issues / release helpers derived from package identity. */
export interface ProjectUrls {
  repositoryUrl: string;
  issuesUrl: string;
  issueUrl(number: number | string): string;
  releaseTagUrl(tag: string): string;
  securityAdvisoryNewUrl: string;
  blobUrl(pathInRepo: string, ref?: string): string;
  treeUrl(pathInRepo: string, ref?: string): string;
}

let cachedIdentity: PackageIdentity | undefined;

/** Absolute path to package.json next to the compiled or source package root. */
export function packageJsonPath(fromUrl = import.meta.url): string {
  return path.resolve(path.dirname(fileURLToPath(fromUrl)), "..", "package.json");
}

/**
 * Reads name, version, and repository/bugs URLs once from package.json.
 * Falls back only when the manifest is missing or incomplete so diagnostics still run.
 */
export function getPackageIdentity(fromUrl = import.meta.url): PackageIdentity {
  if (cachedIdentity) {
    return cachedIdentity;
  }

  try {
    const raw = readFileSync(packageJsonPath(fromUrl), "utf8");
    const parsed = JSON.parse(raw) as {
      name?: unknown;
      version?: unknown;
      repository?: { url?: unknown } | string;
      bugs?: { url?: unknown } | string;
    };
    if (typeof parsed.name === "string" && parsed.name.length > 0 && typeof parsed.version === "string" && parsed.version.length > 0) {
      const repositoryUrl = normalizeGithubRepoUrl(readRepoField(parsed.repository)) ?? FALLBACK_REPO;
      const issuesUrl = normalizeIssuesUrl(readRepoField(parsed.bugs), repositoryUrl);
      cachedIdentity = { name: parsed.name, version: parsed.version, repositoryUrl, issuesUrl };
      return cachedIdentity;
    }
  } catch {
    // Incomplete installs must not crash version or update diagnostics.
  }

  return {
    name: "@dadandlad/palabre",
    version: "0.0.0",
    repositoryUrl: FALLBACK_REPO,
    issuesUrl: `${FALLBACK_REPO}/issues`
  };
}

/** Clears the cached identity (tests only). */
export function resetPackageIdentityCache(): void {
  cachedIdentity = undefined;
}

/** Project URLs built from the current package identity (stable for a process). */
export function getProjectUrls(fromUrl = import.meta.url): ProjectUrls {
  const identity = getPackageIdentity(fromUrl);
  const repo = identity.repositoryUrl;
  return {
    repositoryUrl: repo,
    issuesUrl: identity.issuesUrl,
    issueUrl: (number) => `${identity.issuesUrl.replace(/\/$/, "")}/${number}`,
    releaseTagUrl: (tag) => `${repo}/releases/tag/${tag.startsWith("v") ? tag : `v${tag}`}`,
    securityAdvisoryNewUrl: `${repo}/security/advisories/new`,
    blobUrl: (pathInRepo, ref = "main") => `${repo}/blob/${ref}/${pathInRepo.replace(/^\//, "")}`,
    treeUrl: (pathInRepo, ref = "main") => `${repo}/tree/${ref}/${pathInRepo.replace(/^\//, "")}`
  };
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

function readRepoField(value: { url?: unknown } | string | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (value && typeof value.url === "string") return value.url;
  return undefined;
}

/** Turns a git+https or ssh GitHub URL into `https://github.com/owner/repo`. */
function normalizeGithubRepoUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().replace(/\.git$/i, "");
  const https = trimmed.match(/^git\+https:\/\/github\.com\/([^/]+\/[^/]+)/i)
    ?? trimmed.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)/i);
  if (https) return `https://github.com/${https[1]}`;
  const ssh = trimmed.match(/^git@github\.com:([^/]+\/[^/]+)/i);
  if (ssh) return `https://github.com/${ssh[1]}`;
  return undefined;
}

function normalizeIssuesUrl(bugsUrl: string | undefined, repositoryUrl: string): string {
  if (bugsUrl?.trim()) {
    return bugsUrl.trim().replace(/\/$/, "");
  }
  return `${repositoryUrl}/issues`;
}
