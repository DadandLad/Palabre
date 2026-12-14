/**
 * @file Factory d'adapters : mappe un `AgentConfig` vers l'implémentation `cli`/`cli-pty`/`ollama`
 * correspondante. Le profil du registre (délai connu, sortie qualifiée au défaut exact) et l'identité
 * de configuration sont appliqués ici, en mémoire, sans cas fournisseur dans l'orchestrateur ni
 * écriture de configuration.
 */
import { cliRuntimeProfile } from "../agentRegistry.js";
import { CliAdapter } from "./cli.js";
import { CliPtyAdapter } from "./cli-pty.js";
import { resolveTimeoutMs } from "./cli-shared.js";
import { OllamaAdapter } from "./ollama.js";
import type { AgentAdapter, AgentConfig, ConfigIdentity } from "../types.js";

/** Options de session transmises aux adapters à la création, indépendantes de la config agent persistée. */
export interface AgentRuntimeOptions {
  ollamaUrl?: string;
  /** Identité de la configuration chargée, pour une référence de lecture liée à cette config exacte. */
  configIdentity?: ConfigIdentity;
  /** Override runtime du timeout wall-clock (ms), appliqué en mémoire sans modifier la config. */
  timeoutMs?: number;
}

/** Factory qui instancie l'adapter approprié selon `config.type`. Exhaustive : tout `AgentConfig` valide produit un adapter. */
export function createAgent(name: string, config: AgentConfig, runtime: AgentRuntimeOptions = {}): AgentAdapter {
  const timeoutOverride = runtime.timeoutMs !== undefined ? resolveTimeoutMs(runtime.timeoutMs) : undefined;
  switch (config.type) {
    case "cli": {
      const profile = cliRuntimeProfile(config);
      const effective = profile?.config ?? config;
      const withTimeout = timeoutOverride !== undefined ? { ...effective, timeoutMs: timeoutOverride } : effective;
      return new CliAdapter(name, withTimeout, profile?.runtime, runtime.configIdentity);
    }
    case "cli-pty": {
      const withTimeout = timeoutOverride !== undefined ? { ...config, timeoutMs: timeoutOverride } : config;
      return new CliPtyAdapter(name, withTimeout);
    }
    case "ollama": {
      const withTimeout = timeoutOverride !== undefined ? { ...config, timeoutMs: timeoutOverride } : config;
      return new OllamaAdapter(name, withTimeout, runtime);
    }
  }
}
