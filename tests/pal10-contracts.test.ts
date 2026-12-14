import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "../src/args.js";
import { createTranslator } from "../src/i18n.js";
import { NdjsonRenderer } from "../src/renderers/ndjson.js";
import { parseTimeoutMsFlag } from "../src/runOptions.js";
import { writeSessionCheckpoint, type SessionCheckpoint } from "../src/sessionCheckpoint.js";
import { prepareSessionResume, ResumeValidationError } from "../src/sessionResume.js";
import { createAgent } from "../src/adapters/index.js";
import { getConfigIdentity } from "../src/configTrust.js";
import type { DebateOptions, PalabreConfig } from "../src/types.js";

const messages = createTranslator("en");
const cliEntry = path.resolve(import.meta.dirname, "../src/index.js");

function makeDebateOptions(overrides: Partial<DebateOptions> = {}): DebateOptions {
  return {
    mode: "debate",
    language: "en",
    topic: "Test topic",
    agentA: "alpha",
    agentB: "beta",
    turns: 2,
    session: {
      startedAt: "2026-12-14T18:00:00.000Z",
      localDate: "2026-12-14",
      timeZone: "UTC",
      cwd: "/tmp"
    },
    files: [],
    pullModels: false,
    summaryAgent: "beta",
    summaryEnabled: true,
    earlyStopOnAgreement: true,
    plainOutput: false,
    ...overrides
  };
}

test("NdjsonRenderer.start emits checkpointId (string or null)", () => {
  const chunks: string[] = [];
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    chunks.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;

  try {
    const renderer = new NdjsonRenderer();
    renderer.start(makeDebateOptions({ checkpoint: true, checkpointId: "abc-12345678" }), [
      { name: "alpha", role: "architect", type: "cli" },
      { name: "beta", role: "reviewer", type: "cli" }
    ]);
    renderer.start(makeDebateOptions(), []);
  } finally {
    process.stdout.write = origWrite;
  }

  const events = chunks.join("").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(events.length, 2);
  assert.equal(events[0].v, 1);
  assert.equal(events[0].type, "start");
  assert.equal(events[0].checkpointId, "abc-12345678");
  assert.equal(events[1].checkpointId, null);
});

test("parseArgs and parseTimeoutMsFlag support --timeout-ms", () => {
  const parsed = parseArgs(["resume", "sess-1", "--yes", "--renderer", "ndjson", "--timeout-ms", "600000"], messages);
  assert.equal(parsed.command, "resume");
  assert.deepEqual(parsed.positionals, ["sess-1"]);
  assert.equal(parsed.flags["timeout-ms"], "600000");
  assert.equal(parseTimeoutMsFlag(parsed.flags["timeout-ms"]), 600000);
  assert.equal(parseTimeoutMsFlag(undefined), undefined);
  assert.throws(() => parseTimeoutMsFlag("0"), /positive integer/);
  assert.throws(() => parseTimeoutMsFlag("-5"), /positive integer/);
  assert.throws(() => parseTimeoutMsFlag("abc"), /positive integer/);
});

test("createAgent applies runtime timeoutMs override in memory without mutating config", () => {
  const ollamaConfig = {
    type: "ollama" as const,
    role: "summarizer" as const,
    model: "llama3.2",
    timeoutMs: 500
  };
  const agent = createAgent("ollama-local", ollamaConfig, { timeoutMs: 600_000 });
  assert.equal(agent.name, "ollama-local");
  assert.equal(ollamaConfig.timeoutMs, 500);
});

test("sessions show <id> --json returns positional transcript entries for debate and ask", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "pal10-sessions-show-"));
  try {
    const debateCheckpoint: SessionCheckpoint = {
      v: 1,
      id: "debate-1234",
      createdAt: "2026-12-14T18:00:00.000Z",
      updatedAt: "2026-12-14T18:01:00.000Z",
      status: "failed",
      nextPhase: "summary",
      mode: "debate",
      language: "en",
      topic: "Show debate test",
      agents: [
        { name: "alpha", role: "architect" },
        { name: "beta", role: "reviewer" }
      ],
      turns: 2,
      earlyStopOnAgreement: true,
      summaryEnabled: true,
      summaryAgent: "beta",
      config: { path: path.join(workspace, "palabre.config.json"), sha256: "a".repeat(64) },
      context: [],
      transcript: [
        { agent: "alpha", role: "architect", content: "Turn one text", createdAt: "2026-12-14T18:00:10.000Z" },
        { agent: "beta", role: "reviewer", content: "Turn two text", createdAt: "2026-12-14T18:00:20.000Z" }
      ],
      completedPhases: ["debate"],
      diagnostics: [{ phase: "summary", kind: "timeout", message: "aborted" }]
    };
    await writeSessionCheckpoint(workspace, debateCheckpoint);

    const askCheckpoint: SessionCheckpoint = {
      ...debateCheckpoint,
      id: "ask-5678",
      mode: "ask",
      nextPhase: "summary",
      completedPhases: ["ask"],
      transcript: [
        { agent: "alpha", role: "architect", content: "Ask response 1", createdAt: "2026-12-14T18:00:10.000Z" },
        { agent: "beta", role: "reviewer", content: "Ask response 2", createdAt: "2026-12-14T18:00:20.000Z" }
      ]
    };
    await writeSessionCheckpoint(workspace, askCheckpoint);

    const debateRun = spawnSync(process.execPath, [cliEntry, "sessions", "show", "debate-1234", "--json"], {
      cwd: workspace,
      encoding: "utf8"
    });
    assert.equal(debateRun.status, 0, debateRun.stderr);
    const debateJson = JSON.parse(debateRun.stdout.trim());
    assert.equal(debateJson.v, 1);
    assert.equal(debateJson.session.id, "debate-1234");
    assert.equal(debateJson.session.entries.length, 2);
    assert.equal(debateJson.session.entries[0].turn, 1);
    assert.equal(debateJson.session.entries[0].content, "Turn one text");
    assert.equal(debateJson.session.entries[1].turn, 2);

    const askRun = spawnSync(process.execPath, [cliEntry, "sessions", "show", "ask-5678", "--json"], {
      cwd: workspace,
      encoding: "utf8"
    });
    assert.equal(askRun.status, 0, askRun.stderr);
    const askJson = JSON.parse(askRun.stdout.trim());
    assert.equal(askJson.v, 1);
    assert.equal(askJson.session.entries[0].response, 1);
    assert.equal(askJson.session.entries[1].response, 2);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("resume --renderer ndjson emits structured pre-run error codes on stdout", async () => {
  const workspace = await realpath(await mkdtemp(path.join(os.tmpdir(), "pal10-resume-ndjson-")));
  const fakeHome = await realpath(await mkdtemp(path.join(os.tmpdir(), "pal10-home-")));
  try {
    const configPath = path.join(workspace, "palabre.config.json");
    const config: PalabreConfig = {
      language: "en",
      agents: {
        alpha: { type: "cli", command: process.execPath, args: ["-e", "console.log('ok')"], role: "architect" },
        beta: { type: "cli", command: process.execPath, args: ["-e", "console.log('ok')"], role: "reviewer" }
      }
    };
    await writeFile(configPath, JSON.stringify(config, null, 2), "utf8");
    const identity = await getConfigIdentity(configPath);
    const ctxFile = path.join(workspace, "notes.txt");
    await writeFile(ctxFile, "original content", "utf8");

    // 1. Missing checkpoint -> invalid_checkpoint
    const missingRun = spawnSync(
      process.execPath,
      [cliEntry, "resume", "does-not-exist", "--yes", "--renderer", "ndjson"],
      { cwd: workspace, env: { ...process.env, HOME: fakeHome }, encoding: "utf8" }
    );
    assert.equal(missingRun.status, 1);
    const missingEvt = JSON.parse(missingRun.stdout.trim());
    assert.equal(missingEvt.v, 1);
    assert.equal(missingEvt.type, "error");
    assert.equal(missingEvt.code, "invalid_checkpoint");

    // 2. Config untrusted -> config_untrusted
    const checkpoint: SessionCheckpoint = {
      v: 1,
      id: "sess-untrusted",
      createdAt: "2026-12-14T18:00:00.000Z",
      updatedAt: "2026-12-14T18:01:00.000Z",
      status: "failed",
      nextPhase: "summary",
      mode: "debate",
      language: "en",
      topic: "Pre-run error test",
      agents: [
        { name: "alpha", role: "architect" },
        { name: "beta", role: "reviewer" }
      ],
      turns: 2,
      earlyStopOnAgreement: true,
      summaryEnabled: true,
      summaryAgent: "beta",
      config: identity,
      context: [{ path: "notes.txt", sha256: "b".repeat(64) }],
      transcript: [
        { agent: "alpha", role: "architect", content: "T1", createdAt: "2026-12-14T18:00:10.000Z" },
        { agent: "beta", role: "reviewer", content: "T2", createdAt: "2026-12-14T18:00:20.000Z" }
      ],
      completedPhases: ["debate"],
      diagnostics: []
    };
    await writeSessionCheckpoint(workspace, checkpoint);

    const untrustedRun = spawnSync(
      process.execPath,
      [cliEntry, "resume", "sess-untrusted", "--yes", "--renderer", "ndjson"],
      { cwd: workspace, env: { ...process.env, HOME: fakeHome }, encoding: "utf8" }
    );
    assert.equal(untrustedRun.status, 1);
    const untrustedEvt = JSON.parse(untrustedRun.stdout.trim());
    assert.equal(untrustedEvt.type, "error");
    assert.equal(untrustedEvt.code, "config_untrusted");

    // 3. Trust config in isolated fakeHome via CLI, then hit config_changed and context_changed
    const trustRun = spawnSync(
      process.execPath,
      [cliEntry, "config", "--trust-config"],
      { cwd: workspace, env: { ...process.env, HOME: fakeHome }, encoding: "utf8" }
    );
    assert.equal(trustRun.status, 0, trustRun.stderr);

    const trustedIdentity = await getConfigIdentity(configPath);
    await writeSessionCheckpoint(workspace, { ...checkpoint, id: "sess-drift", config: trustedIdentity });

    const driftRun = spawnSync(
      process.execPath,
      [cliEntry, "resume", "sess-drift", "--yes", "--renderer", "ndjson"],
      { cwd: workspace, env: { ...process.env, HOME: fakeHome }, encoding: "utf8" }
    );
    assert.equal(driftRun.status, 1);
    const driftEvt = JSON.parse(driftRun.stdout.trim());
    assert.equal(driftEvt.type, "error");
    assert.equal(driftEvt.code, "context_changed");

    // 4. Unsupported version -> unsupported_version
    const sessionsDir = path.join(workspace, ".palabre", "sessions");
    await mkdir(sessionsDir, { recursive: true });
    await writeFile(path.join(sessionsDir, "sess-v99.json"), JSON.stringify({ v: 99, id: "sess-v99" }), "utf8");
    const v99Run = spawnSync(
      process.execPath,
      [cliEntry, "resume", "sess-v99", "--yes", "--renderer", "ndjson"],
      { cwd: workspace, env: { ...process.env, HOME: fakeHome }, encoding: "utf8" }
    );
    assert.equal(v99Run.status, 1);
    const v99Evt = JSON.parse(v99Run.stdout.trim());
    assert.equal(v99Evt.type, "error");
    assert.equal(v99Evt.code, "unsupported_version");
  } finally {
    await rm(workspace, { recursive: true, force: true });
    await rm(fakeHome, { recursive: true, force: true });
  }
});
