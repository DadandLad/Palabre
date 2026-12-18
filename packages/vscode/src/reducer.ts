/** @file Pure panel state reducer over NDJSON v1 events. Invariant: a `start` event during a resume keeps turns already rendered. Unknown event types are ignored, never treated as success. */
import {
  NDJSON_SCHEMA_VERSION,
  type NdjsonBaseEvent,
  type ChatStartParams,
  type PanelFailure,
  type PanelState,
  type SessionShowResponse,
  type StartRunParams,
  type TranscriptEntry
} from "./types";

export type PanelAction =
  | { type: "start-new"; params: StartRunParams }
  | { type: "start-chat"; params: ChatStartParams }
  | { type: "start-hydrating"; sessionId: string }
  /** `viewOnly`: show a saved session without resuming it (sidebar Open). */
  | { type: "hydrated"; session: SessionShowResponse["session"]; viewOnly?: boolean }
  | { type: "start-resume"; sessionId: string }
  | { type: "ndjson"; event: NdjsonBaseEvent }
  | { type: "malformed-line"; line: string }
  | { type: "process-exit"; code: number | null; stderr: string };

/** Empty idle panel state. */
export function createInitialState(): PanelState {
  return {
    phase: "idle",
    mode: "debate",
    topic: "",
    turns: 0,
    checkpointId: null,
    agents: [],
    entries: [],
    notices: [],
    warnings: [],
    activeAgent: null,
    outputPath: null,
    failure: null,
    lastParams: null,
    lastChat: null,
    exitCode: null
  };
}

function classifyFailure(
  rawCode: string | undefined,
  kind: string | undefined,
  phase: string | undefined,
  message: string,
  checkpointId: string | null
): PanelFailure {
  const code = rawCode || kind || "runtime_error";
  const lower = `${code} ${kind ?? ""} ${message}`.toLowerCase();
  const isTimeout =
    code === "timeout" ||
    kind === "timeout" ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("operation was aborted");
  const isDrift =
    code === "context_changed" ||
    code === "config_changed" ||
    code === "config_missing" ||
    lower.includes("context changed");
  const isUntrusted = code === "config_untrusted";
  const nonResumableCode =
    isDrift ||
    code === "already_completed" ||
    code === "invalid_checkpoint" ||
    code === "unsupported_version" ||
    code === "missing_agent" ||
    code === "schema_mismatch";

  return {
    code,
    kind,
    phase,
    message,
    isTimeout,
    isDrift,
    isUntrusted,
    canResume: Boolean(checkpointId) && !nonResumableCode && !isUntrusted
  };
}

function upsertEntry(entries: TranscriptEntry[], next: TranscriptEntry): TranscriptEntry[] {
  const idx = entries.findIndex((e) => e.kind === next.kind && e.index === next.index);
  if (idx >= 0) {
    const copy = [...entries];
    copy[idx] = next;
    return copy;
  }
  return [...entries, next];
}

/** Applies one panel action and returns the next state without mutating the input. */
export function reducePanelState(state: PanelState, action: PanelAction): PanelState {
  switch (action.type) {
    case "start-new":
      return {
        ...createInitialState(),
        phase: "running",
        mode: action.params.mode,
        topic: action.params.topic,
        turns: action.params.turns ?? 0,
        lastParams: action.params
      };

    case "start-chat":
      return {
        ...createInitialState(),
        phase: "running",
        mode: "chat",
        topic: action.params.topic,
        lastChat: action.params,
        agents: [{ name: action.params.agent, role: action.params.role ?? "" }]
      };

    case "start-hydrating":
      return {
        ...createInitialState(),
        phase: "hydrating",
        checkpointId: action.sessionId
      };

    case "hydrated": {
      const s = action.session;
      const rawEntries: Array<{
        turn?: number;
        response?: number;
        agent: string;
        role: string;
        content: string;
        createdAt: string;
      }> =
        s.entries ??
        s.transcript.map((m, i) => ({
          ...(s.mode === "ask" ? { response: i + 1 } : { turn: i + 1 }),
          agent: m.agent,
          role: m.role,
          content: m.content,
          createdAt: m.createdAt
        }));
      const entries: TranscriptEntry[] = rawEntries.map((entry, idx) => ({
        kind: s.mode === "ask" ? "ask" : "debate",
        index: entry.turn ?? entry.response ?? idx + 1,
        agent: entry.agent,
        role: entry.role,
        content: entry.content,
        createdAt: entry.createdAt
      }));

      const base: PanelState = {
        ...state,
        phase: "resuming",
        mode: s.mode,
        topic: s.topic,
        turns: s.turns,
        checkpointId: s.id,
        agents: s.agents.map((a) => ({ name: a.name, role: a.role })),
        entries,
        failure: null,
        exitCode: null
      };
      if (!action.viewOnly) return base;
      if (s.status === "completed" || s.nextPhase === null) {
        return { ...base, phase: "completed" };
      }
      // Viewing an unfinished session: show it as stopped, with Resume when the CLI says it can resume.
      const cancelled = s.status === "cancelled";
      return {
        ...base,
        phase: cancelled ? "cancelled" : "failed",
        failure: {
          code: cancelled ? "cancelled" : "interrupted",
          message: `Session ${s.status}. Next: ${s.nextPhase}.`,
          isTimeout: false,
          isDrift: false,
          isUntrusted: false,
          canResume: s.status !== "running"
        }
      };
    }

    case "start-resume":
      return {
        ...state,
        phase: "resuming",
        checkpointId: action.sessionId,
        failure: null,
        activeAgent: null,
        exitCode: null
      };

    case "malformed-line":
      return {
        ...state,
        warnings: [...state.warnings, `Ignored malformed NDJSON line: ${action.line.slice(0, 120)}`]
      };

    case "ndjson": {
      const event = action.event;
      if (event.v !== NDJSON_SCHEMA_VERSION) {
        return {
          ...state,
          phase: "failed",
          activeAgent: null,
          failure: classifyFailure(
            "schema_mismatch",
            undefined,
            undefined,
            `Unsupported Palabre NDJSON schema version: ${String(event.v)} (expected ${NDJSON_SCHEMA_VERSION}).`,
            state.checkpointId
          )
        };
      }

      switch (event.type) {
        case "start": {
          const isResume = state.phase === "resuming";
          const rawCheckpointId = typeof event.checkpointId === "string" ? event.checkpointId : null;
          const mode: PanelState["mode"] = event.mode === "ask" ? "ask" : event.mode === "chat" ? "chat" : "debate";
          const topic = typeof event.topic === "string" ? event.topic : state.topic;
          const turns = typeof event.turns === "number" ? event.turns : state.turns;
          const agents = Array.isArray(event.agents)
            ? (event.agents as Array<{ name: string; role: string; type?: string }>)
            : state.agents;

          return {
            ...state,
            phase: isResume ? "resuming" : "running",
            mode,
            topic,
            turns,
            agents,
            checkpointId: rawCheckpointId ?? state.checkpointId,
            // CRITICAL: preserve rendered turns 1..N across resumed `start` event
            entries: isResume ? state.entries : [],
            failure: null
          };
        }

        case "notice": {
          const msg = typeof event.message === "string" ? event.message : "";
          // Defensive: never rely on notice as primary ID, only record notice text
          return msg ? { ...state, notices: [...state.notices, msg] } : state;
        }

        case "warning": {
          const msg = typeof event.message === "string" ? event.message : "";
          return msg ? { ...state, warnings: [...state.warnings, msg] } : state;
        }

        case "turn-start":
          return {
            ...state,
            activeAgent: {
              agent: String(event.agent ?? ""),
              role: String(event.role ?? ""),
              label: `Turn ${String(event.turn ?? "")}/${String(event.totalTurns ?? state.turns)}`
            }
          };

        case "ask-response-start":
          return {
            ...state,
            activeAgent: {
              agent: String(event.agent ?? ""),
              role: String(event.role ?? ""),
              label: `Response ${String(event.response ?? "")}/${String(event.totalResponses ?? "")}`
            }
          };

        case "summary-start":
          return {
            ...state,
            activeAgent: {
              agent: String(event.agent ?? ""),
              role: String(event.role ?? "summarizer"),
              label: "Summary"
            }
          };

        case "thinking-start":
          // Debate/Ask already show the turn; Chat has no turn-start, so thinking marks the agent as busy.
          if (state.mode !== "chat") return state;
          return {
            ...state,
            activeAgent: { agent: String(event.agent ?? ""), role: String(event.role ?? ""), label: "Thinking" }
          };

        case "thinking-end":
          return state;

        case "chat-user-message":
        case "chat-message":
        case "chat-consultation": {
          const kind: TranscriptEntry["kind"] =
            event.type === "chat-user-message" ? "user" : event.type === "chat-message" ? "chat" : "consult";
          return {
            ...state,
            activeAgent: event.type === "chat-user-message" ? state.activeAgent : null,
            entries: [
              ...state.entries,
              {
                kind,
                index: state.entries.length + 1,
                agent: String(event.agent ?? ""),
                role: String(event.role ?? ""),
                content: String(event.content ?? "")
              }
            ]
          };
        }

        case "chat-consultation-start":
          return {
            ...state,
            activeAgent: { agent: String(event.agent ?? ""), role: String(event.role ?? ""), label: "Consulting" }
          };

        case "chat-agent-changed": {
          const agent = String(event.agent ?? "");
          return {
            ...state,
            agents: [{ name: agent, role: String(event.role ?? "") }],
            notices: [...state.notices, `Now talking to ${agent}.`]
          };
        }

        case "message":
          return {
            ...state,
            activeAgent: null,
            entries: upsertEntry(state.entries, {
              kind: "debate",
              index: typeof event.turn === "number" ? event.turn : state.entries.length + 1,
              agent: String(event.agent ?? ""),
              role: String(event.role ?? ""),
              content: String(event.content ?? "")
            })
          };

        case "ask-response":
          return {
            ...state,
            activeAgent: null,
            entries: upsertEntry(state.entries, {
              kind: "ask",
              index: typeof event.response === "number" ? event.response : state.entries.length + 1,
              agent: String(event.agent ?? ""),
              role: String(event.role ?? ""),
              content: String(event.content ?? "")
            })
          };

        case "summary-message":
          return {
            ...state,
            activeAgent: null,
            entries: upsertEntry(state.entries, {
              kind: "summary",
              index: 1,
              agent: String(event.agent ?? ""),
              role: String(event.role ?? "summarizer"),
              content: String(event.content ?? "")
            })
          };

        case "error": {
          const kind = typeof event.kind === "string" ? event.kind : undefined;
          const code = typeof event.code === "string" ? event.code : undefined;
          const phase = typeof event.phase === "string" ? event.phase : undefined;
          const message = typeof event.message === "string" ? event.message : "Palabre error";

          if (kind === "cancelled" || code === "cancelled") {
            return {
              ...state,
              phase: "cancelled",
              activeAgent: null,
              failure: classifyFailure("cancelled", "cancelled", phase, message, state.checkpointId)
            };
          }

          return {
            ...state,
            phase: "failed",
            activeAgent: null,
            failure: classifyFailure(code, kind, phase, message, state.checkpointId)
          };
        }

        case "done": {
          const outputPath = typeof event.outputPath === "string" ? event.outputPath : null;
          if (state.phase === "failed" || state.phase === "cancelled") {
            return { ...state, activeAgent: null, outputPath };
          }
          return {
            ...state,
            phase: "completed",
            activeAgent: null,
            outputPath
          };
        }

        default:
          // Forward-compatible: ignore unknown NDJSON event types without crashing.
          return state;
      }
    }

    case "process-exit": {
      const code = action.code;
      const nextBase: PanelState = { ...state, activeAgent: null, exitCode: code };

      if (code === 130) {
        return {
          ...nextBase,
          phase: "cancelled",
          failure:
            state.failure ??
            classifyFailure("cancelled", "cancelled", undefined, "Session cancelled.", state.checkpointId)
        };
      }

      if (state.phase === "completed" || state.phase === "failed" || state.phase === "cancelled") {
        return nextBase;
      }

      if (code === 0) {
        return { ...nextBase, phase: "completed" };
      }

      const stderrMsg = action.stderr.trim() || `Palabre exited with code ${String(code ?? "unknown")}.`;
      return {
        ...nextBase,
        phase: "failed",
        failure: classifyFailure(undefined, undefined, undefined, stderrMsg, state.checkpointId)
      };
    }
  }
}
