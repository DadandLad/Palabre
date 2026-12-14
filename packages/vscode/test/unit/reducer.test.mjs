import test from "node:test";
import assert from "node:assert/strict";
import { createInitialState, reducePanelState } from "../../dist/reducer.js";

test("in-panel resume preserves turns 1..N when resumed stream emits start", () => {
  let state = createInitialState();
  state = reducePanelState(state, {
    type: "start-new",
    params: { mode: "debate", topic: "Test", turns: 2 }
  });
  state = reducePanelState(state, {
    type: "ndjson",
    event: { v: 1, type: "start", mode: "debate", topic: "Test", turns: 2, checkpointId: "sess-1" }
  });
  state = reducePanelState(state, {
    type: "ndjson",
    event: { v: 1, type: "message", turn: 1, agent: "claude", role: "architect", content: "Turn 1" }
  });
  state = reducePanelState(state, {
    type: "ndjson",
    event: { v: 1, type: "message", turn: 2, agent: "antigravity", role: "reviewer", content: "Turn 2" }
  });
  state = reducePanelState(state, {
    type: "ndjson",
    event: { v: 1, type: "error", phase: "summary", kind: "timeout", message: "This operation was aborted" }
  });
  assert.equal(state.phase, "failed");
  assert.equal(state.failure?.isTimeout, true);
  assert.equal(state.failure?.canResume, true);

  // Resume in panel
  state = reducePanelState(state, { type: "start-resume", sessionId: "sess-1" });
  state = reducePanelState(state, {
    type: "ndjson",
    event: { v: 1, type: "start", mode: "debate", topic: "Test", turns: 2, checkpointId: "sess-1" }
  });
  // Turns 1..2 MUST still be present!
  assert.equal(state.entries.length, 2);
  assert.equal(state.entries[0].content, "Turn 1");
  assert.equal(state.entries[1].content, "Turn 2");

  state = reducePanelState(state, {
    type: "ndjson",
    event: { v: 1, type: "summary-message", agent: "ollama-local", role: "summarizer", content: "Done summary" }
  });
  state = reducePanelState(state, {
    type: "ndjson",
    event: { v: 1, type: "done", outputPath: "/tmp/out.md" }
  });
  assert.equal(state.phase, "completed");
  assert.equal(state.entries.length, 3);
  assert.equal(state.entries[2].kind, "summary");
});

test("cold resume hydrates saved transcript before appending summary", () => {
  let state = createInitialState();
  state = reducePanelState(state, { type: "start-hydrating", sessionId: "sess-cold" });
  state = reducePanelState(state, {
    type: "hydrated",
    session: {
      v: 1,
      id: "sess-cold",
      mode: "debate",
      status: "failed",
      topic: "Cold topic",
      turns: 2,
      agents: [
        { name: "claude", role: "architect" },
        { name: "antigravity", role: "reviewer" }
      ],
      nextPhase: "summary",
      transcript: [],
      entries: [
        { turn: 1, agent: "claude", role: "architect", content: "Hydrated 1", createdAt: "2026-12-14T00:00:01Z" },
        { turn: 2, agent: "antigravity", role: "reviewer", content: "Hydrated 2", createdAt: "2026-12-14T00:00:02Z" }
      ]
    }
  });
  assert.equal(state.phase, "resuming");
  assert.equal(state.entries.length, 2);
  assert.equal(state.entries[0].content, "Hydrated 1");

  state = reducePanelState(state, {
    type: "ndjson",
    event: { v: 1, type: "start", mode: "debate", topic: "Cold topic", turns: 2, checkpointId: "sess-cold" }
  });
  assert.equal(state.entries.length, 2);
});

test("error code routing classifies drift, untrusted, schema_mismatch, and cancel", () => {
  let base = reducePanelState(createInitialState(), { type: "start-resume", sessionId: "sess-1" });

  const drift = reducePanelState(base, {
    type: "ndjson",
    event: { v: 1, type: "error", code: "context_changed", message: "Context changed: a.ts" }
  });
  assert.equal(drift.failure?.isDrift, true);
  assert.equal(drift.failure?.canResume, false);

  const untrusted = reducePanelState(base, {
    type: "ndjson",
    event: { v: 1, type: "error", code: "config_untrusted", message: "Config not trusted" }
  });
  assert.equal(untrusted.failure?.isUntrusted, true);
  assert.equal(untrusted.failure?.canResume, false);

  const badSchema = reducePanelState(base, {
    type: "ndjson",
    event: { v: 99, type: "start" }
  });
  assert.equal(badSchema.phase, "failed");
  assert.equal(badSchema.failure?.code, "schema_mismatch");

  const cancelled = reducePanelState(base, { type: "process-exit", code: 130, stderr: "" });
  assert.equal(cancelled.phase, "cancelled");
});
