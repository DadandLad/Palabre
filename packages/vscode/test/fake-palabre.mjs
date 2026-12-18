#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const args = process.argv.slice(2);
const scenario = process.env.FAKE_PALABRE_SCENARIO || "normal";
const stateFile = process.env.FAKE_PALABRE_STATE || "";

function readState() {
  if (!stateFile || !existsSync(stateFile)) {
    return { calls: [], turnCounts: {}, summaryCount: 0, cwd: null };
  }
  return JSON.parse(readFileSync(stateFile, "utf8"));
}

function saveState(state) {
  if (stateFile) {
    writeFileSync(stateFile, JSON.stringify(state, null, 2), "utf8");
  }
}

function emit(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

if (args[0] === "--version") {
  process.stdout.write(`${process.env.FAKE_PALABRE_VERSION || "0.24.0"}\n`);
  process.exit(0);
}

const state = readState();
state.calls.push({ args, cwd: process.cwd() });
state.cwd = process.cwd();
saveState(state);

if (args[0] === "agents" && args.includes("--json")) {
  emit({
    v: 1,
    roles: ["implementer", "reviewer", "architect", "scout", "critic", "summarizer"],
    agents: [
      { name: "codex", type: "cli", role: "implementer", available: true },
      { name: "claude", type: "cli", role: "reviewer", available: true },
      { name: "ollama-local", type: "ollama", role: "critic", available: false }
    ],
    defaults: { askAgents: ["codex", "claude"] }
  });
  process.exit(0);
}

if (args[0] === "chat") {
  // Interactive Chat: one reply per chat-send, export on chat-end, done on stdin close.
  const agent = args[args.indexOf("--agent-a") + 1];
  emit({ v: 1, type: "start", mode: "chat", topic: args[args.indexOf("--topic") + 1], agents: [{ name: agent, role: "implementer" }] });
  const { createInterface } = await import("node:readline");
  const rl = createInterface({ input: process.stdin });
  let ended = false;
  for await (const line of rl) {
    const input = JSON.parse(line);
    if (input.type === "chat-send") {
      emit({ v: 1, type: "chat-user-message", agent: "user", role: "architect", content: input.content, createdAt: "t" });
      emit({ v: 1, type: "thinking-start", agent, role: "implementer" });
      emit({ v: 1, type: "thinking-end" });
      emit({ v: 1, type: "chat-message", agent, role: "implementer", content: `echo: ${input.content}`, createdAt: "t" });
    } else if (input.type === "chat-consult") {
      emit({ v: 1, type: "chat-consultation-start", agent: input.agent, role: "reviewer" });
      emit({ v: 1, type: "chat-consultation", agent: input.agent, role: "reviewer", content: "second opinion", createdAt: "t" });
    } else if (input.type === "chat-end") {
      emit({ v: 1, type: "done", outputPath: "/tmp/chat-export.md" });
      ended = true;
      break;
    }
  }
  if (!ended) emit({ v: 1, type: "done", outputPath: null });
  process.exit(0);
}

if (args[0] === "sessions") {
  if (args[1] === "show") {
    const id = args[2];
    emit({
      v: 1,
      session: {
        v: 1,
        id,
        mode: "debate",
        status: "failed",
        topic: "Cold resume topic",
        turns: 2,
        agents: [
          { name: "claude", role: "architect" },
          { name: "antigravity", role: "reviewer" }
        ],
        nextPhase: "summary",
        transcript: [
          { agent: "claude", role: "architect", content: "Saved turn 1", createdAt: "2026-12-14T18:00:01Z" },
          { agent: "antigravity", role: "reviewer", content: "Saved turn 2", createdAt: "2026-12-14T18:00:02Z" }
        ],
        entries: [
          { turn: 1, agent: "claude", role: "architect", content: "Saved turn 1", createdAt: "2026-12-14T18:00:01Z" },
          { turn: 2, agent: "antigravity", role: "reviewer", content: "Saved turn 2", createdAt: "2026-12-14T18:00:02Z" }
        ]
      }
    });
    process.exit(0);
  }
  if (args[1] === "delete") {
    emit({ v: 1, deleted: { id: args[2] } });
    process.exit(0);
  }
  emit({
    v: 1,
    sessions: [
      {
        valid: true,
        id: "sess-1",
        status: "failed",
        mode: "debate",
        topic: "Cold resume topic",
        updatedAt: "2026-12-14T18:01:00Z",
        responses: 2,
        nextPhase: "summary",
        resumable: true
      }
    ]
  });
  process.exit(0);
}

if (args[0] === "resume") {
  const id = args[1];
  if (scenario === "context_changed") {
    emit({ v: 1, type: "error", code: "context_changed", message: "Context changed: foo.ts" });
    process.exit(1);
  }
  if (scenario === "stderr_drift") {
    process.stderr.write("Context changed or cannot be found: foo.ts\n");
    process.exit(1);
  }
  if (scenario === "schema_v2") {
    emit({ v: 2, type: "start", checkpointId: id });
    process.exit(0);
  }

  // Successful resume from summary phase: NEVER replay turns 1..2!
  emit({
    v: 1,
    type: "start",
    mode: "debate",
    topic: "Debate topic",
    turns: 2,
    agents: [
      { name: "claude", role: "architect", type: "cli" },
      { name: "antigravity", role: "reviewer", type: "cli" }
    ],
    checkpointId: id
  });
  emit({ v: 1, type: "summary-start", agent: "ollama-local", role: "summarizer" });
  state.summaryCount += 1;
  saveState(state);
  emit({ v: 1, type: "summary-message", agent: "ollama-local", role: "summarizer", content: "Resumed summary complete." });
  emit({ v: 1, type: "done", outputPath: "/tmp/out.debate.md" });
  process.exit(0);
}

if (args[0] === "run" || args[0] === "ask") {
  const checkpointId = "sess-1";
  if (scenario === "hang_for_cancel") {
    emit({
      v: 1,
      type: "start",
      mode: "debate",
      topic: "Cancel test",
      turns: 2,
      agents: [],
      checkpointId
    });
    process.on("SIGTERM", () => {
      emit({ v: 1, type: "error", phase: "debate", kind: "cancelled", message: "Cancelled by user" });
      process.exit(130);
    });
    setInterval(() => {}, 1000);
  } else {
    emit({
      v: 1,
      type: "start",
      mode: args[0] === "ask" ? "ask" : "debate",
      topic: "Debate topic",
      turns: 2,
      agents: [
        { name: "claude", role: "architect", type: "cli" },
        { name: "antigravity", role: "reviewer", type: "cli" }
      ],
      checkpointId
    });

    if (scenario === "malformed_and_unknown") {
      process.stdout.write("{broken json line\n");
      emit({ v: 1, type: "future-event-type", payload: 42 });
    }

    emit({ v: 1, type: "turn-start", turn: 1, totalTurns: 2, agent: "claude", role: "architect" });
    state.turnCounts["1"] = (state.turnCounts["1"] || 0) + 1;
    saveState(state);
    emit({ v: 1, type: "message", turn: 1, agent: "claude", role: "architect", content: "Turn 1 content" });

    emit({ v: 1, type: "turn-start", turn: 2, totalTurns: 2, agent: "antigravity", role: "reviewer" });
    state.turnCounts["2"] = (state.turnCounts["2"] || 0) + 1;
    saveState(state);
    emit({ v: 1, type: "message", turn: 2, agent: "antigravity", role: "reviewer", content: "Turn 2 content" });

    if (scenario === "summary_timeout") {
      emit({ v: 1, type: "summary-start", agent: "ollama-local", role: "summarizer" });
      emit({
        v: 1,
        type: "error",
        phase: "summary",
        kind: "timeout",
        message: "This operation was aborted"
      });
      emit({ v: 1, type: "done", outputPath: null });
      process.exit(1);
    }

    emit({ v: 1, type: "summary-start", agent: "ollama-local", role: "summarizer" });
    state.summaryCount += 1;
    saveState(state);
    emit({ v: 1, type: "summary-message", agent: "ollama-local", role: "summarizer", content: "Final summary." });
    emit({ v: 1, type: "done", outputPath: "/tmp/out.debate.md" });
    process.exit(0);
  }
}
