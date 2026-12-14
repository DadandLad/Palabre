/** @file Update source must match this package's own name, never bare upstream `palabre`. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  getPackageIdentity,
  getProjectUrls,
  globalPackageDirName,
  npmInstallSpec,
  npmLatestUrl,
  resetPackageIdentityCache
} from "../src/packageIdentity.js";
import { createUpdatePlan } from "../src/update.js";

const packageJson = JSON.parse(
  readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8")
) as { name: string; version: string };

test("package identity matches package.json and is not bare palabre", () => {
  resetPackageIdentityCache();
  const identity = getPackageIdentity();
  assert.equal(identity.name, packageJson.name);
  assert.equal(identity.version, packageJson.version);
  assert.notEqual(identity.name, "palabre");
  assert.ok(identity.name.startsWith("@"), "fork package must be scoped");
});

test("npm latest URL and install specs derive from package.json name", () => {
  resetPackageIdentityCache();
  const { name } = getPackageIdentity();
  assert.equal(npmLatestUrl(name), "https://registry.npmjs.org/@dadandlad%2Fpalabre/latest");
  assert.equal(npmInstallSpec(name, "0.23.0"), "@dadandlad/palabre@0.23.0");
  assert.ok(!npmInstallSpec(name, "0.23.0").startsWith("palabre@"));
  assert.equal(globalPackageDirName(name), "@dadandlad/palabre");
});

test("project URLs derive from package.json and are not JuReyms", () => {
  resetPackageIdentityCache();
  const urls = getProjectUrls();
  assert.equal(urls.repositoryUrl, "https://github.com/DadandLad/Palabre");
  assert.equal(urls.issuesUrl, "https://github.com/DadandLad/Palabre/issues");
  assert.equal(urls.issueUrl(128), "https://github.com/DadandLad/Palabre/issues/128");
  assert.equal(urls.releaseTagUrl("0.23.0"), "https://github.com/DadandLad/Palabre/releases/tag/v0.23.0");
  assert.doesNotMatch(urls.repositoryUrl, /JuReyms/);
});

test("createUpdatePlan never installs bare palabre and needs a resolved version", () => {
  resetPackageIdentityCache();
  const { name } = getPackageIdentity();
  assert.deepEqual(createUpdatePlan("pnpm-global"), []);
  assert.deepEqual(createUpdatePlan("npm-global", "0.17.0"), [
    { command: "npm", args: ["install", "--global", `${name}@0.17.0`] }
  ]);
  for (const step of createUpdatePlan("pnpm-global", "0.17.0")) {
    assert.ok(step.args.every(arg => arg !== "palabre@0.17.0" && arg !== "palabre@latest"));
    assert.ok(step.args.some(arg => arg === `${name}@0.17.0`));
  }
});
