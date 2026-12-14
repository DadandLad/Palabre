import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareSemver, verifyCliVersion } from "../../dist/env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fakeBin = path.resolve(__dirname, "../fake-palabre.mjs");
chmodSync(fakeBin, 0o755);

test("version gate rejects upstream 0.23.0 (no checkpointId) and accepts fork 0.24.0", async () => {
  const upstream = await verifyCliVersion(fakeBin, { ...process.env, FAKE_PALABRE_VERSION: "0.23.0" }, "0.24.0");
  assert.equal(upstream.ok, false);
  assert.equal(upstream.version, "0.23.0");
  assert.match(upstream.reason ?? "", /older than required minimum 0\.24\.0/);

  const fork = await verifyCliVersion(fakeBin, { ...process.env, FAKE_PALABRE_VERSION: "0.24.0" }, "0.24.0");
  assert.equal(fork.ok, true);
});

test("compareSemver orders versions and ignores prerelease suffix", () => {
  assert.equal(compareSemver("0.23.0", "0.24.0"), -1);
  assert.equal(compareSemver("v0.24.0", "0.24.0"), 0);
  assert.equal(compareSemver("0.24.1-beta.1", "0.24.0"), 1);
});
