/** @file Interface language resolution. This fork is English-only at runtime (PAL-5). */
import type { Language } from "./types.js";
import { createTranslator } from "./messages/index.js";

/** Language used when no explicit source provides a valid one. */
export const DEFAULT_LANGUAGE: Language = "en";
/** Languages accepted by `parseLanguage`/`resolveLanguage` on this fork. */
export const SUPPORTED_LANGUAGES = ["en"] as const;

/** Language sources to combine, in the precedence documented on `resolveLanguage`. */
interface ResolveLanguageOptions {
  explicitLanguage?: string;
  configLanguage?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Validates a Palabre language.
 * French (`fr`) is rejected with a migration hint; only English remains selectable.
 */
export function parseLanguage(value: string | undefined, source = "language"): Language | undefined {
  const normalized = value?.trim().toLowerCase();

  if (!normalized) {
    return undefined;
  }

  if (normalized === "en") {
    return "en";
  }

  if (normalized === "fr") {
    throw new Error(
      `${source}: French interface support was removed on this fork. Use English (en), or omit the setting to use the default.`
    );
  }

  throw new Error(createTranslator(DEFAULT_LANGUAGE).common.invalidLanguage(source, value ?? "", SUPPORTED_LANGUAGES));
}

/**
 * Resolves the interface language by precedence:
 * explicit CLI flag -> `PALABRE_LANGUAGE` -> config -> English default.
 */
export function resolveLanguage(options: ResolveLanguageOptions = {}): Language {
  const env = options.env ?? process.env;

  return parseLanguage(options.explicitLanguage, "--language")
    ?? parseLanguage(env.PALABRE_LANGUAGE, "PALABRE_LANGUAGE")
    ?? parseLanguage(options.configLanguage, "config.language")
    ?? DEFAULT_LANGUAGE;
}

export { createTranslator };
