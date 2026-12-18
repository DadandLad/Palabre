import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildChatArgs, buildResumeArgs, buildStartArgs, PalabreRunner } from "../../dist/runner.js";
import { createInitialState, reducePanelState } from "../../dist/reducer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fakeBin = path.resolve(__dirname, "../fake-palabre.mjs");
chmodSync(fakeBin, 0o755);

test("argument builders always pass --checkpoint for Debate/Ask and never for Chat", () => {
  const debateArgs = buildStartArgs({ mode: "debate", topic: "T1", turns: 4 });
  assert.ok(debateArgs.includes("--checkpoint"));
  assert.ok(debateArgs.includes("--renderer"));
  assert.ok(debateArgs.includes("ndjson"));
  assert.ok(!debateArgs.includes("--files"));

  const askArgs = buildStartArgs({ mode: "ask", topic: "Q1", files: ["README.md"] });
  assert.ok(askArgs.includes("--checkpoint"));
  assert.ok(askArgs.includes("--files"));

  const chatArgs = buildChatArgs({ topic: "Hello", agent: "claude", role: "critic" });
  assert.ok(!chatArgs.includes("--checkpoint"));
  assert.deepEqual(chatArgs, ["chat", "--topic", "Hello", "--agent-a", "claude", "--renderer", "ndjson", "--role-a", "critic"]);

  const roleArgs = buildStartArgs({ mode: "debate", topic: "T", agents: ["codex", "claude"], roleA: "architect", roleB: "critic" });
  assert.deepEqual(roleArgs.slice(-8), ["--agent-a", "codex", "--agent-b", "claude", "--role-a", "architect", "--role-b", "critic"]);
  assert.ok(buildStartArgs({ mode: "ask", topic: "Q", askRole: "reviewer" }).join(" ").includes("--ask-role reviewer"));

  const resumeArgs = buildResumeArgs("sess-1", 600_000);
  assert.deepEqual(resumeArgs, ["resume", "sess-1", "--yes", "--renderer", "ndjson", "--timeout-ms", "600000"]);
});

test("summary timeout -> resume completes summary without replaying finished turns", async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pal-ext-runner-"));
  const stateFile = path.join(tmpDir, "state.json");
  try {
    const runner = new PalabreRunner(fakeBin, {
      ...process.env,
      FAKE_PALABRE_SCENARIO: "summary_timeout",
      FAKE_PALABRE_STATE: stateFile
    });

    let state = reducePanelState(createInitialState(), {
      type: "start-new",
      params: { mode: "debate", topic: "Debate topic", turns: 2 }
    });

    const run1 = runner.startSession(tmpDir, { mode: "debate", topic: "Debate topic", turns: 2 }, {
      onEvent: (event) => {
        state = reducePanelState(state, { type: "ndjson", event });
      },
      onMalformedLine: (line) => {
        state = reducePanelState(state, { type: "malformed-line", line });
      },
      onExit: (code, stderr) => {
        state = reducePanelState(state, { type: "process-exit", code, stderr });
      }
    });

    const exit1 = await run1.done;
    assert.equal(exit1.code, 1);
    assert.equal(state.phase, "failed");
    assert.equal(state.checkpointId, "sess-1");
    assert.equal(state.entries.length, 2);
    assert.equal(state.failure?.isTimeout, true);

    // Now resume with 10m timeout override
    const runner2 = new PalabreRunner(fakeBin, {
      ...process.env,
      FAKE_PALABRE_SCENARIO: "normal",
      FAKE_PALABRE_STATE: stateFile
    });
    state = reducePanelState(state, { type: "start-resume", sessionId: "sess-1" });
    const run2 = runner2.resumeSession(tmpDir, "sess-1", 600_000, {
      onEvent: (event) => {
        state = reducePanelState(state, { type: "ndjson", event });
      },
      onMalformedLine: (line) => {
        state = reducePanelState(state, { type: "malformed-line", line });
      },
      onExit: (code, stderr) => {
        state = reducePanelState(state, { type: "process-exit", code, stderr });
      }
    });

    const exit2 = await run2.done;
    assert.equal(exit2.code, 0);
    assert.equal(state.phase, "completed");
    assert.equal(state.entries.length, 3);
    assert.equal(state.entries[0].content, "Turn 1 content");
    assert.equal(state.entries[1].content, "Turn 2 content");
    assert.equal(state.entries[2].content, "Resumed summary complete.");

    // Assert NO AGENT REPLAY via fake binary turn counters!
    const persisted = JSON.parse(readFileSync(stateFile, "utf8"));
    assert.equal(persisted.turnCounts["1"], 1, "Turn 1 must not be replayed on resume");
    assert.equal(persisted.turnCounts["2"], 1, "Turn 2 must not be replayed on resume");
    assert.equal(persisted.summaryCount, 1);
    // Verify workspace cwd was passed explicitly
    assert.equal(path.basename(persisted.cwd), path.basename(tmpDir));
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("pre-NDJSON stderr failure surfaces drift message and start-new CTA", async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pal-ext-stderr-"));
  try {
    const runner = new PalabreRunner(fakeBin, {
      ...process.env,
      FAKE_PALABRE_SCENARIO: "stderr_drift"
    });
    let state = reducePanelState(createInitialState(), { type: "start-resume", sessionId: "sess-1" });
    const run = runner.resumeSession(tmpDir, "sess-1", undefined, {
      onEvent: (event) => {
        state = reducePanelState(state, { type: "ndjson", event });
      },
      onMalformedLine: () => {},
      onExit: (code, stderr) => {
        state = reducePanelState(state, { type: "process-exit", code, stderr });
      }
    });
    await run.done;
    assert.equal(state.phase, "failed");
    assert.equal(state.failure?.isDrift, true);
    assert.match(state.failure?.message ?? "", /Context changed or cannot be found: foo\.ts/);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("malformed NDJSON line and unknown event type do not crash stream", async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pal-ext-malformed-"));
  try {
    const runner = new PalabreRunner(fakeBin, {
      ...process.env,
      FAKE_PALABRE_SCENARIO: "malformed_and_unknown"
    });
    let state = reducePanelState(createInitialState(), {
      type: "start-new",
      params: { mode: "debate", topic: "Debate topic", turns: 2 }
    });
    const run = runner.startSession(tmpDir, { mode: "debate", topic: "Debate topic", turns: 2 }, {
      onEvent: (event) => {
        state = reducePanelState(state, { type: "ndjson", event });
      },
      onMalformedLine: (line) => {
        state = reducePanelState(state, { type: "malformed-line", line });
      },
      onExit: (code, stderr) => {
        state = reducePanelState(state, { type: "process-exit", code, stderr });
      }
    });
    await run.done;
    assert.equal(state.phase, "completed");
    assert.equal(state.warnings.length, 1);
    assert.equal(state.entries.length, 3);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("cancel sends SIGTERM, exits 130, blocks double-resume while active, and leaves no orphan", async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pal-ext-cancel-"));
  try {
    const runner = new PalabreRunner(fakeBin, {
      ...process.env,
      FAKE_PALABRE_SCENARIO: "hang_for_cancel"
    });
    let state = reducePanelState(createInitialState(), {
      type: "start-new",
      params: { mode: "debate", topic: "Cancel test", turns: 2 }
    });

    let startedResolve;
    const started = new Promise((r) => {
      startedResolve = r;
    });

    const handle = runner.startSession(tmpDir, { mode: "debate", topic: "Cancel test", turns: 2 }, {
      onEvent: (event) => {
        state = reducePanelState(state, { type: "ndjson", event });
        if (event.type === "start") startedResolve();
      },
      onMalformedLine: () => {},
      onExit: (code, stderr) => {
        state = reducePanelState(state, { type: "process-exit", code, stderr });
      }
    });

    await started;
    assert.equal(runner.isSessionActive("sess-1"), true);
    assert.throws(() => runner.resumeSession(tmpDir, "sess-1", undefined, {
      onEvent: () => {},
      onMalformedLine: () => {},
      onExit: () => {}
    }), /already running/);

    await handle.cancel();
    assert.equal(state.phase, "cancelled");
    assert.equal(state.exitCode, 130);
    assert.equal(runner.isSessionActive("sess-1"), false);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("cold resume uses sessions --json and sessions show <id> --json", async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pal-ext-cold-"));
  try {
    const runner = new PalabreRunner(fakeBin, { ...process.env, FAKE_PALABRE_SCENARIO: "normal" });
    const list = await runner.listSessions(tmpDir);
    assert.equal(list.length, 1);
    assert.equal(list[0].id, "sess-1");

    const shown = await runner.showSession(tmpDir, "sess-1");
    assert.equal(shown.v, 1);
    assert.equal(shown.session.entries?.length, 2);
    assert.equal(shown.session.entries?.[0].turn, 1);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
