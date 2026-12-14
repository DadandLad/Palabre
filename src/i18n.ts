/** @file Interface language resolution (en/fr) by precedence flag > env > config > default. */
import type { Language } from "./types.js";
import { createTranslator } from "./messages/index.js";

/** Language used when no explicit source (flag, env, config) provides a valid one. */
export const DEFAULT_LANGUAGE: Language = "en";
/** Languages accepted by `parseLanguage`/`resolveLanguage`. */
export const SUPPORTED_LANGUAGES = ["fr", "en"] as const;

/** Language sources to combine, in the precedence documented on `resolveLanguage`. */
interface ResolveLanguageOptions {
  explicitLanguage?: string;
  configLanguage?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Validates a Palabre language.
 * The contract stays intentionally strict while the interface supports only
 * English and French (French catalogue retained until PAL-5).
 */
export function parseLanguage(value: string | undefined, source = "language"): Language | undefined {
  const normalized = value?.trim().toLowerCase();

  if (!normalized) {
    return undefined;
  }

  if ((SUPPORTED_LANGUAGES as readonly string[]).includes(normalized)) {
    return normalized as Language;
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
