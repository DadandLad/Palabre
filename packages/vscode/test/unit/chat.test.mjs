import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PalabreRunner, chatInputLine } from "../../dist/runner.js";
import { createInitialState, reducePanelState } from "../../dist/reducer.js";
import { validateRunRequest } from "../../dist/composer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fakeBin = path.resolve(__dirname, "../fake-palabre.mjs");
chmodSync(fakeBin, 0o755);

test("composer validation: subject, two different debate agents, turn range, ask and chat agents", () => {
  assert.match(validateRunRequest({ mode: "debate", topic: " " }), /subject/);
  assert.match(validateRunRequest({ mode: "debate", topic: "T", agentA: "codex", agentB: "codex", turns: 4 }), /different/);
  assert.match(validateRunRequest({ mode: "debate", topic: "T", agentA: "codex", agentB: "claude", turns: 0 }), /Turns/);
  assert.equal(validateRunRequest({ mode: "debate", topic: "T", agentA: "codex", agentB: "claude", turns: 4 }), null);
  assert.match(validateRunRequest({ mode: "ask", topic: "T", askAgents: [] }), /at least one/);
  assert.equal(validateRunRequest({ mode: "ask", topic: "T", askAgents: ["claude"] }), null);
  assert.match(validateRunRequest({ mode: "chat", topic: "T" }), /chat with/);
  assert.equal(validateRunRequest({ mode: "chat", topic: "T", agentA: "claude" }), null);
});

test("chat input lines follow the CLI Chat protocol v1", () => {
  assert.equal(chatInputLine({ type: "chat-send", content: "hi" }), '{"v":1,"type":"chat-send","content":"hi"}\n');
  assert.equal(chatInputLine({ type: "chat-end" }), '{"v":1,"type":"chat-end"}\n');
});

test("listAgents reads palabre agents --json", async () => {
  const runner = new PalabreRunner(fakeBin, process.env);
  const catalog = await runner.listAgents(os.tmpdir());
  assert.deepEqual(catalog.agents.map((a) => [a.name, a.available]), [["codex", true], ["claude", true], ["ollama-local", false]]);
  assert.ok(catalog.roles.includes("critic"));
  assert.deepEqual(catalog.defaults.askAgents, ["codex", "claude"]);
});

test("chat round trip: send, consult, end -> transcript and export, never --checkpoint", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pal-chat-"));
  try {
    const runner = new PalabreRunner(fakeBin, process.env);
    let state = reducePanelState(createInitialState(), { type: "start-chat", params: { topic: "Hi", agent: "claude" } });
    let resolveReply;
    let replies = 0;
    const handle = runner.startChat(dir, { topic: "Hi", agent: "claude" }, {
      onEvent: (event) => {
        state = reducePanelState(state, { type: "ndjson", event });
        if (event.type === "chat-message" || event.type === "chat-consultation") {
          replies += 1;
          resolveReply?.();
        }
      },
      onMalformedLine: () => assert.fail("malformed"),
      onExit: (code, stderr) => { state = reducePanelState(state, { type: "process-exit", code, stderr }); }
    });
    assert.ok(!handle.args.includes("--checkpoint"));
    const waitReply = (n) => new Promise((r) => { resolveReply = () => { if (replies >= n) r(); }; if (replies >= n) r(); });

    assert.equal(handle.send({ type: "chat-send", content: "hello" }), true);
    await waitReply(1);
    assert.equal(state.activeAgent, null, "agent idle after replying: it is the user's turn");
    handle.send({ type: "chat-consult", agent: "codex" });
    await waitReply(2);
    handle.send({ type: "chat-end" });
    const { code } = await handle.done;

    assert.equal(code, 0);
    assert.equal(state.mode, "chat");
    assert.deepEqual(state.entries.map((e) => [e.kind, e.content]), [
      ["user", "hello"], ["chat", "echo: hello"], ["consult", "second opinion"]
    ]);
    assert.equal(state.phase, "completed");
    assert.equal(state.outputPath, "/tmp/chat-export.md");
    assert.equal(handle.send({ type: "chat-send", content: "late" }), false, "send after exit reports false");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const shown = (over) => ({
  v: 1, id: "s1", mode: "debate", status: "failed", topic: "T", turns: 2, nextPhase: "summary",
  agents: [{ name: "a", role: "implementer" }, { name: "b", role: "critic" }],
  transcript: [
    { agent: "a", role: "implementer", content: "one", createdAt: "x" },
    { agent: "b", role: "critic", content: "two", createdAt: "x" }
  ],
  ...over
});

test("History Open (view only) shows a failed session as stopped with Resume, not as running", () => {
  const state = reducePanelState(createInitialState(), { type: "hydrated", session: shown(), viewOnly: true });
  assert.equal(state.phase, "failed");
  assert.equal(state.entries.length, 2);
  assert.equal(state.failure.canResume, true);
});

test("History Open of a completed or externally running session offers no Resume", () => {
  assert.equal(reducePanelState(createInitialState(), { type: "hydrated", session: shown({ status: "completed", nextPhase: null }), viewOnly: true }).phase, "completed");
  const running = reducePanelState(createInitialState(), { type: "hydrated", session: shown({ status: "running" }), viewOnly: true });
  assert.equal(running.failure.canResume, false);
});
