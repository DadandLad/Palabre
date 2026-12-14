/** @file Spawns the `palabre` CLI with `shell: false`, frames NDJSON lines, blocks double resume of a session, and cancels with SIGTERM then SIGKILL after a grace period. */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import type {
  AgentCatalog,
  ChatStartParams,
  NdjsonBaseEvent,
  SessionInventoryEntry,
  SessionShowResponse,
  StartRunParams
} from "./types";

const execFileAsync = promisify(execFile);
const CANCEL_GRACE_MS = 3000;

/**
 * Build CLI arguments for starting a Debate or Ask session.
 * Always passes `--checkpoint` and `--renderer ndjson` for Debate/Ask.
 * Never attaches implicit workspace files; only opt-in `params.files` are passed.
 */
export function buildStartArgs(params: StartRunParams): string[] {
  const args: string[] = [
    params.mode === "ask" ? "ask" : "run",
    "--mode",
    params.mode,
    "--topic",
    params.topic,
    "--checkpoint",
    "--renderer",
    "ndjson"
  ];
  if (params.turns !== undefined && params.turns > 0 && params.mode === "debate") {
    args.push("--turns", String(params.turns));
  }
  if (params.agents && params.agents.length > 0) {
    if (params.mode === "ask") {
      args.push("--agents", ...params.agents);
    } else {
      if (params.agents[0]) args.push("--agent-a", params.agents[0]);
      if (params.agents[1]) args.push("--agent-b", params.agents[1]);
    }
  }
  if (params.mode === "debate") {
    if (params.roleA) args.push("--role-a", params.roleA);
    if (params.roleB) args.push("--role-b", params.roleB);
  } else if (params.askRole) {
    args.push("--ask-role", params.askRole);
  }
  if (params.files && params.files.length > 0) {
    args.push("--files", ...params.files);
  }
  if (params.timeoutMs !== undefined && params.timeoutMs > 0) {
    args.push("--timeout-ms", String(Math.floor(params.timeoutMs)));
  }
  return args;
}

/** Build CLI arguments for Chat mode (never passes `--checkpoint`). Messages then go over stdin. */
export function buildChatArgs(params: ChatStartParams): string[] {
  const args = ["chat", "--topic", params.topic, "--agent-a", params.agent, "--renderer", "ndjson"];
  if (params.role) args.push("--role-a", params.role);
  if (params.files && params.files.length > 0) args.push("--files", ...params.files);
  return args;
}

/** One line of the CLI's Chat input protocol v1. */
export type ChatInput =
  | { type: "chat-send"; content: string }
  | { type: "chat-consult"; agent: string }
  | { type: "chat-use"; agent: string }
  | { type: "chat-end" };

/** Serialises a Chat input command as one stdin line. */
export function chatInputLine(input: ChatInput): string {
  return `${JSON.stringify({ v: 1, ...input })}\n`;
}

/** Build CLI arguments for resuming a checkpointed Debate or Ask session. */
export function buildResumeArgs(sessionId: string, timeoutMs?: number): string[] {
  const args = ["resume", sessionId, "--yes", "--renderer", "ndjson"];
  if (timeoutMs !== undefined && timeoutMs > 0) {
    args.push("--timeout-ms", String(Math.floor(timeoutMs)));
  }
  return args;
}

export interface StreamHandlers {
  onEvent: (event: NdjsonBaseEvent) => void;
  onMalformedLine: (line: string) => void;
  onExit: (code: number | null, stderr: string) => void;
}

export interface ActiveRunHandle {
  readonly pid: number | undefined;
  readonly args: string[];
  cancel: () => Promise<void>;
  done: Promise<{ code: number | null; stderr: string }>;
  /** Chat only: writes one input line. Returns false once the process has exited. */
  send?: (input: ChatInput) => boolean;
}

/**
 * Manages Palabre CLI child processes with `shell: false`, NDJSON line framing,
 * in-flight session locking (prevents double-resume), and graceful SIGTERM->SIGKILL shutdown.
 */
export class PalabreRunner {
  private readonly activeProcesses = new Set<ChildProcess>();
  private readonly activeSessionIds = new Set<string>();

  constructor(
    private readonly bin: string,
    private readonly env: NodeJS.ProcessEnv
  ) {}

  isSessionActive(sessionId: string): boolean {
    return this.activeSessionIds.has(sessionId);
  }

  startSession(cwd: string, params: StartRunParams, handlers: StreamHandlers): ActiveRunHandle {
    const args = buildStartArgs(params);
    return this.spawnStreaming(cwd, args, null, handlers);
  }

  /** Starts a Chat session with stdin open for `send`. */
  startChat(cwd: string, params: ChatStartParams, handlers: StreamHandlers): ActiveRunHandle {
    return this.spawnStreaming(cwd, buildChatArgs(params), null, handlers, true);
  }

  resumeSession(
    cwd: string,
    sessionId: string,
    timeoutMs: number | undefined,
    handlers: StreamHandlers
  ): ActiveRunHandle {
    if (this.activeSessionIds.has(sessionId)) {
      throw new Error(`Session ${sessionId} is already running in this window.`);
    }
    const args = buildResumeArgs(sessionId, timeoutMs);
    return this.spawnStreaming(cwd, args, sessionId, handlers);
  }

  private spawnStreaming(
    cwd: string,
    args: string[],
    initialSessionId: string | null,
    handlers: StreamHandlers,
    interactive = false
  ): ActiveRunHandle {
    let trackedSessionId: string | null = initialSessionId;
    if (trackedSessionId) {
      this.activeSessionIds.add(trackedSessionId);
    }

    const child = spawn(this.bin, args, {
      cwd,
      env: this.env,
      shell: false,
      stdio: [interactive ? "pipe" : "ignore", "pipe", "pipe"]
    });
    this.activeProcesses.add(child);

    let stdoutBuffer = "";
    let stderrBuffer = "";
    let exited = false;
    let killTimer: NodeJS.Timeout | undefined;

    const processLine = (rawLine: string) => {
      const line = rawLine.replace(/\r$/, "");
      if (!line.trim()) return;
      try {
        const parsed = JSON.parse(line) as NdjsonBaseEvent;
        if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") {
          handlers.onMalformedLine(line);
          return;
        }
        if (parsed.type === "start" && typeof parsed.checkpointId === "string" && parsed.checkpointId) {
          if (!trackedSessionId) {
            trackedSessionId = parsed.checkpointId;
            this.activeSessionIds.add(trackedSessionId);
          }
        }
        handlers.onEvent(parsed);
      } catch {
        handlers.onMalformedLine(line);
      }
    };

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      let newlineIdx = stdoutBuffer.indexOf("\n");
      while (newlineIdx >= 0) {
        const line = stdoutBuffer.slice(0, newlineIdx);
        stdoutBuffer = stdoutBuffer.slice(newlineIdx + 1);
        processLine(line);
        newlineIdx = stdoutBuffer.indexOf("\n");
      }
    });

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderrBuffer += chunk;
    });

    const done = new Promise<{ code: number | null; stderr: string }>((resolve) => {
      const finalize = (code: number | null) => {
        if (exited) return;
        exited = true;
        if (killTimer) clearTimeout(killTimer);
        if (stdoutBuffer.trim()) {
          processLine(stdoutBuffer);
          stdoutBuffer = "";
        }
        this.activeProcesses.delete(child);
        if (trackedSessionId) {
          this.activeSessionIds.delete(trackedSessionId);
        }
        handlers.onExit(code, stderrBuffer);
        resolve({ code, stderr: stderrBuffer });
      };

      child.on("error", (err) => {
        stderrBuffer += (stderrBuffer ? "\n" : "") + err.message;
        finalize(1);
      });

      child.on("close", (code, signal) => {
        if (code === null && (signal === "SIGINT" || signal === "SIGTERM")) {
          finalize(130);
        } else {
          finalize(code);
        }
      });
    });

    const cancel = async (): Promise<void> => {
      if (exited) return;
      try {
        child.kill("SIGTERM");
      } catch {
        return;
      }
      killTimer = setTimeout(() => {
        if (!exited) {
          try {
            child.kill("SIGKILL");
          } catch {
            // already exited
          }
        }
      }, CANCEL_GRACE_MS);
      await done;
    };

    const send = interactive
      ? (input: ChatInput): boolean => {
          if (exited || !child.stdin || child.stdin.destroyed) return false;
          child.stdin.write(chatInputLine(input));
          return true;
        }
      : undefined;
    child.stdin?.on("error", () => {
      // The CLI closed stdin (session ended); `send` reports false from then on.
    });

    return { pid: child.pid, args, cancel, done, send };
  }

  async listSessions(cwd: string, limit = 20): Promise<SessionInventoryEntry[]> {
    const { stdout } = await execFileAsync(
      this.bin,
      ["sessions", "--json", "--limit", String(limit)],
      { cwd, env: this.env, timeout: 10_000, maxBuffer: 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout.trim()) as { v: number; sessions: SessionInventoryEntry[] };
    if (parsed.v !== 1 || !Array.isArray(parsed.sessions)) {
      throw new Error(`Unexpected sessions --json payload (v=${String(parsed?.v)}).`);
    }
    return parsed.sessions;
  }

  /** Agents, roles and defaults from `palabre agents --json` (v1), for the composer pickers. */
  async listAgents(cwd: string): Promise<AgentCatalog> {
    const { stdout } = await execFileAsync(this.bin, ["agents", "--json"], {
      cwd, env: this.env, timeout: 15_000, maxBuffer: 1024 * 1024
    });
    const parsed = JSON.parse(stdout.trim()) as Partial<AgentCatalog> & { v?: number };
    if (parsed.v !== 1 || !Array.isArray(parsed.agents)) {
      throw new Error(`Unexpected agents --json payload (v=${String(parsed?.v)}).`);
    }
    return {
      agents: parsed.agents.map((a) => ({ name: a.name, type: a.type, role: a.role, available: a.available !== false })),
      roles: Array.isArray(parsed.roles) ? parsed.roles : [],
      defaults: parsed.defaults ?? {}
    };
  }

  async showSession(cwd: string, sessionId: string): Promise<SessionShowResponse> {
    const { stdout } = await execFileAsync(
      this.bin,
      ["sessions", "show", sessionId, "--json"],
      { cwd, env: this.env, timeout: 10_000, maxBuffer: 4 * 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout.trim()) as SessionShowResponse;
    if (parsed.v !== 1 || !parsed.session) {
      throw new Error(`Unexpected sessions show payload (v=${String(parsed?.v)}).`);
    }
    return parsed;
  }

  async deleteSession(cwd: string, sessionId: string): Promise<void> {
    await execFileAsync(
      this.bin,
      ["sessions", "delete", sessionId, "--yes", "--json"],
      { cwd, env: this.env, timeout: 10_000, maxBuffer: 256 * 1024 }
    );
  }

  async trustConfig(cwd: string): Promise<void> {
    await execFileAsync(
      this.bin,
      ["config", "--trust-config"],
      { cwd, env: this.env, timeout: 10_000, maxBuffer: 256 * 1024 }
    );
  }

  async disposeAll(): Promise<void> {
    const kills: Promise<void>[] = [];
    for (const child of Array.from(this.activeProcesses)) {
      kills.push(
        new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {
              // ignore
            }
            resolve();
          }, CANCEL_GRACE_MS);
          child.once("close", () => {
            clearTimeout(timer);
            resolve();
          });
          try {
            child.kill("SIGTERM");
          } catch {
            clearTimeout(timer);
            resolve();
          }
        })
      );
    }
    await Promise.all(kills);
  }
}
