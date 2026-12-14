import test from "node:test";
import assert from "node:assert/strict";
import { renderSidebarHtml } from "../../dist/sidebarHtml.js";
import { createInitialState, reducePanelState } from "../../dist/reducer.js";

const now = Date.parse("2026-12-14T12:00:00Z");
const base = { loading: false, resumeTimeoutMs: 600_000 };
const session = (over) => ({
  valid: true, id: "s1", status: "failed", mode: "debate", topic: "Tabs or spaces?",
  updatedAt: "2026-12-14T11:30:00Z", responses: 2, nextPhase: "summary", resumable: true, ...over
});

test("sidebar always offers New Debate, New Ask and Doctor", () => {
  const html = renderSidebarHtml({ ...base, folders: [] }, now);
  for (const cmd of ["new-debate", "new-ask", "doctor"]) assert.match(html, new RegExp(`data-cmd="${cmd}"`));
  assert.match(html, /Open a folder/);
});

test("resumable session shows Resume, extended Resume, Open and Delete with folder and id", () => {
  const html = renderSidebarHtml({ ...base, folders: [{ name: "ws", cwd: "/ws", sessions: [session()] }] }, now);
  assert.match(html, /data-cmd="resume" data-folder="0" data-id="s1"/);
  assert.match(html, /Resume \(10m timeout\)/);
  assert.match(html, /data-cmd="open"/);
  assert.match(html, /data-cmd="delete"/);
  assert.match(html, /next: summary · 30m ago/);
});

test("completed session has no Resume", () => {
  const html = renderSidebarHtml({ ...base, folders: [{ name: "ws", cwd: "/ws", sessions: [session({ status: "completed", nextPhase: null, resumable: false })] }] }, now);
  assert.doesNotMatch(html, /data-cmd="resume"/);
  assert.match(html, /done/);
});

test("CLI text is escaped and invalid checkpoints can only be deleted", () => {
  const html = renderSidebarHtml({
    ...base,
    folders: [{ name: "ws", cwd: "/ws", sessions: [
      session({ topic: "<img src=x onerror=alert(1)>" }),
      { valid: false, id: "bad", updatedAt: "2026-12-14T11:00:00Z", warning: "<b>broken</b>" }
    ] }]
  }, now);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x/);
  assert.match(html, /&lt;b&gt;broken/);
  assert.doesNotMatch(html, /data-cmd="resume" data-folder="0" data-id="bad"/);
});

test("CLI error and multi-root folder headings", () => {
  assert.match(renderSidebarHtml({ ...base, folders: [], cliError: "Palabre CLI 0.23.0 is older" }, now), /older/);
  const html = renderSidebarHtml({ ...base, folders: [
    { name: "alpha", cwd: "/a", sessions: [] },
    { name: "beta", cwd: "/b", sessions: [session()] }
  ] }, now);
  assert.match(html, /<h3>alpha<\/h3>/);
  assert.match(html, /data-folder="1" data-id="s1"/);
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

test("Open (view only) shows a failed session as stopped with Resume, not as running", () => {
  const state = reducePanelState(createInitialState(), { type: "hydrated", session: shown(), viewOnly: true });
  assert.equal(state.phase, "failed");
  assert.equal(state.entries.length, 2);
  assert.equal(state.failure.canResume, true);
});

test("Open (view only) of a completed or externally running session offers no Resume", () => {
  assert.equal(reducePanelState(createInitialState(), { type: "hydrated", session: shown({ status: "completed", nextPhase: null }), viewOnly: true }).phase, "completed");
  const running = reducePanelState(createInitialState(), { type: "hydrated", session: shown({ status: "running" }), viewOnly: true });
  assert.equal(running.failure.canResume, false);
});
