/** @file Shared types for the panel state and the CLI public contracts (NDJSON v1, `sessions --json`, `sessions show --json`). */
export const NDJSON_SCHEMA_VERSION = 1 as const;

export type OrchestrationMode = "debate" | "ask";
/** Every mode the composer offers. Chat has no checkpoint, so it never resumes. */
export type SessionMode = OrchestrationMode | "chat";
export type PanelPhase =
  | "idle"
  | "hydrating"
  | "running"
  | "resuming"
  | "completed"
  | "failed"
  | "cancelled";

export interface StartRunParams {
  mode: OrchestrationMode;
  topic: string;
  turns?: number;
  agents?: string[];
  files?: string[];
  timeoutMs?: number;
  /** Role overrides from "Roles (advanced)": `--role-a`, `--role-b` (Debate) and `--ask-role` (Ask). */
  roleA?: string;
  roleB?: string;
  askRole?: string;
}

/** A Chat session: one agent, driven over stdin with the CLI's Chat input protocol v1. */
export interface ChatStartParams {
  topic: string;
  agent: string;
  role?: string;
  files?: string[];
}

export interface TranscriptEntry {
  kind: "debate" | "ask" | "summary" | "user" | "chat" | "consult";
  index: number;
  agent: string;
  role: string;
  content: string;
  createdAt?: string;
}

export type FailureCode =
  | "config_missing"
  | "config_changed"
  | "config_untrusted"
  | "context_changed"
  | "already_completed"
  | "invalid_checkpoint"
  | "unsupported_version"
  | "missing_agent"
  | "pre_run_error"
  | "schema_mismatch"
  | "timeout"
  | "cancelled"
  | "interrupted"
  | "runtime_error";

export interface PanelFailure {
  code: string;
  kind?: string;
  phase?: string;
  message: string;
  isTimeout: boolean;
  isDrift: boolean;
  isUntrusted: boolean;
  canResume: boolean;
}

export interface PanelState {
  phase: PanelPhase;
  mode: SessionMode;
  topic: string;
  turns: number;
  checkpointId: string | null;
  agents: Array<{ name: string; role: string; type?: string }>;
  entries: TranscriptEntry[];
  notices: string[];
  warnings: string[];
  activeAgent: { agent: string; role: string; label: string } | null;
  outputPath: string | null;
  failure: PanelFailure | null;
  lastParams: StartRunParams | null;
  /** Set for Chat sessions, so "Start new" can reopen the same agent. */
  lastChat: ChatStartParams | null;
  exitCode: number | null;
}

export interface NdjsonBaseEvent {
  v: number;
  type: string;
  [key: string]: unknown;
}

export interface SessionInventoryValid {
  valid: true;
  id: string;
  status: "running" | "failed" | "cancelled" | "completed";
  mode: OrchestrationMode;
  topic: string;
  updatedAt: string;
  responses: number;
  nextPhase: "debate" | "ask" | "summary" | null;
  resumable: boolean;
}

export interface SessionInventoryInvalid {
  valid: false;
  id: string;
  updatedAt: string;
  warning: string;
}

export type SessionInventoryEntry = SessionInventoryValid | SessionInventoryInvalid;

export interface SessionShowResponse {
  v: number;
  session: {
    v: number;
    id: string;
    mode: OrchestrationMode;
    status: "running" | "failed" | "cancelled" | "completed";
    topic: string;
    turns: number;
    agents: Array<{ name: string; role: string; model?: string }>;
    nextPhase: "debate" | "ask" | "summary" | null;
    transcript: Array<{ agent: string; role: string; content: string; createdAt: string }>;
    entries?: Array<{
      turn?: number;
      response?: number;
      agent: string;
      role: string;
      content: string;
      createdAt: string;
    }>;
  };
}

/** `palabre agents --json` v1, reduced to what the composer uses. */
export interface AgentCatalog {
  agents: Array<{ name: string; type?: string; role?: string; available: boolean }>;
  roles: string[];
  defaults: { askAgents?: string[]; [key: string]: unknown };
}
