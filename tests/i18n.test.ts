/** @file Language resolution and localized messages; this fork is English-default (PAL-4/5). */
import test from "node:test";
import assert from "node:assert/strict";
import { createTranslator, parseLanguage, resolveLanguage } from "../src/i18n.js";

test("parseLanguage accepts English", () => {
  assert.equal(parseLanguage("en"), "en");
  assert.equal(parseLanguage("EN"), "en");
});

test("parseLanguage rejects French with a migration hint", () => {
  assert.throws(
    () => parseLanguage("fr", "--language"),
    /French interface support was removed/
  );
});

test("parseLanguage rejects unsupported languages", () => {
  assert.throws(
    () => parseLanguage("de", "--language"),
    /Invalid --language: de/
  );
});

test("resolveLanguage applies CLI, env, config, fallback precedence", () => {
  assert.equal(resolveLanguage({ explicitLanguage: "en", configLanguage: "en", env: { PALABRE_LANGUAGE: "en" } }), "en");
  assert.equal(resolveLanguage({ configLanguage: "en", env: {} }), "en");
  assert.equal(resolveLanguage({ env: {} }), "en");
  assert.throws(() => resolveLanguage({ configLanguage: "fr", env: {} }), /French interface support was removed/);
});

test("createTranslator always returns English messages", () => {
  assert.equal(createTranslator("en").adapterErrors.hint("command-not-found"), "Check that the CLI is installed, authenticated, and available in PATH.");
  assert.equal(createTranslator("fr").common.errorPrefix, "Error");
  assert.equal(createTranslator("en").doctor.cliVersion("0.6.5"), "CLI version: 0.6.5");
  assert.equal(createTranslator("en").common.topicRequired, "The --subject parameter is required.");
  assert.match(createTranslator("en").help.render("codex-claude"), /Quick start/);
});
