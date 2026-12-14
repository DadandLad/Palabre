/** @file Webview panel for one Debate/Ask session: streams NDJSON into the reducer, renders the transcript, and routes Resume / Start new / Trust actions. */
import * as vscode from "vscode";
import { createInitialState, reducePanelState, type PanelAction } from "./reducer";
import type { ActiveRunHandle, PalabreRunner } from "./runner";
import type { PanelState, StartRunParams } from "./types";

export interface PanelCallbacks {
  onTrustConfig: (cwd: string) => Promise<void>;
  getResumeTimeoutMs: () => number;
  /** Called when a run or resume process exits (the sidebar refreshes its list). */
  onRunEnded?: () => void;
}

/** Manages the Palabre Debate/Ask WebviewPanel lifecycle, streaming updates, and Resume CTAs. */
export class PalabrePanel {
  private readonly panel: vscode.WebviewPanel;
  private state: PanelState = createInitialState();
  private activeRun: ActiveRunHandle | null = null;
  private disposed = false;

  constructor(
    private readonly cwd: string,
    private readonly runner: PalabreRunner,
    private readonly callbacks: PanelCallbacks,
    title = "Palabre"
  ) {
    this.panel = vscode.window.createWebviewPanel(
      "dadandlad.palabre.panel",
      title,
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true }
    );

    this.panel.onDidDispose(() => {
      this.disposed = true;
      if (this.activeRun) {
        void this.activeRun.cancel();
        this.activeRun = null;
      }
    });

    this.panel.webview.onDidReceiveMessage((msg: { command?: string }) => {
      void this.handleMessage(msg);
    });

    this.render();
  }

  reveal(): void {
    if (!this.disposed) {
      this.panel.reveal(vscode.ViewColumn.Beside);
    }
  }

  private dispatch(action: PanelAction): void {
    this.state = reducePanelState(this.state, action);
    this.render();
  }

  async startNew(params: StartRunParams): Promise<void> {
    if (this.activeRun) {
      vscode.window.showWarningMessage("A Palabre session is already running in this panel.");
      return;
    }
    this.panel.title = `Palabre: ${params.topic.slice(0, 40)}`;
    this.dispatch({ type: "start-new", params });
    this.activeRun = this.runner.startSession(this.cwd, params, {
      onEvent: (event) => this.dispatch({ type: "ndjson", event }),
      onMalformedLine: (line) => this.dispatch({ type: "malformed-line", line }),
      onExit: (code, stderr) => {
        this.activeRun = null;
        this.dispatch({ type: "process-exit", code, stderr });
        this.callbacks.onRunEnded?.();
      }
    });
  }

  async resumeInPanel(timeoutMs?: number): Promise<void> {
    const sessionId = this.state.checkpointId;
    if (!sessionId) {
      vscode.window.showErrorMessage("No checkpoint ID available to resume.");
      return;
    }
    if (this.activeRun || this.runner.isSessionActive(sessionId)) {
      vscode.window.showWarningMessage(`Session ${sessionId} is already running.`);
      return;
    }
    this.dispatch({ type: "start-resume", sessionId });
    this.activeRun = this.runner.resumeSession(this.cwd, sessionId, timeoutMs, {
      onEvent: (event) => this.dispatch({ type: "ndjson", event }),
      onMalformedLine: (line) => this.dispatch({ type: "malformed-line", line }),
      onExit: (code, stderr) => {
        this.activeRun = null;
        this.dispatch({ type: "process-exit", code, stderr });
        this.callbacks.onRunEnded?.();
      }
    });
  }

  async coldResume(sessionId: string, timeoutMs?: number): Promise<void> {
    if (this.activeRun || this.runner.isSessionActive(sessionId)) {
      vscode.window.showWarningMessage(`Session ${sessionId} is already running.`);
      return;
    }
    this.dispatch({ type: "start-hydrating", sessionId });
    try {
      const shown = await this.runner.showSession(this.cwd, sessionId);
      this.panel.title = `Palabre: ${shown.session.topic.slice(0, 40)}`;
      this.dispatch({ type: "hydrated", session: shown.session });
    } catch (err) {
      this.dispatch({
        type: "process-exit",
        code: 1,
        stderr: err instanceof Error ? err.message : String(err)
      });
      return;
    }

    this.activeRun = this.runner.resumeSession(this.cwd, sessionId, timeoutMs, {
      onEvent: (event) => this.dispatch({ type: "ndjson", event }),
      onMalformedLine: (line) => this.dispatch({ type: "malformed-line", line }),
      onExit: (code, stderr) => {
        this.activeRun = null;
        this.dispatch({ type: "process-exit", code, stderr });
        this.callbacks.onRunEnded?.();
      }
    });
  }

  /** Shows a saved session's transcript without running anything; Resume stays available when the CLI allows it. */
  async openSaved(sessionId: string): Promise<void> {
    this.dispatch({ type: "start-hydrating", sessionId });
    try {
      const shown = await this.runner.showSession(this.cwd, sessionId);
      this.panel.title = `Palabre: ${shown.session.topic.slice(0, 40)}`;
      this.dispatch({ type: "hydrated", session: shown.session, viewOnly: true });
    } catch (err) {
      this.dispatch({ type: "process-exit", code: 1, stderr: err instanceof Error ? err.message : String(err) });
    }
  }

  private async handleMessage(msg: { command?: string }): Promise<void> {
    switch (msg.command) {
      case "cancel":
        if (this.activeRun) {
          await this.activeRun.cancel();
        }
        break;
      case "resume":
        await this.resumeInPanel();
        break;
      case "resume-extended":
        await this.resumeInPanel(this.callbacks.getResumeTimeoutMs());
        break;
      case "start-new":
        if (this.state.lastParams) {
          await this.startNew(this.state.lastParams);
        } else {
          await vscode.commands.executeCommand("dadandlad.palabre.newDebate");
        }
        break;
      case "trust-config":
        await this.callbacks.onTrustConfig(this.cwd);
        break;
      case "open-output":
        if (this.state.outputPath) {
          const doc = await vscode.workspace.openTextDocument(this.state.outputPath);
          await vscode.window.showTextDocument(doc);
        }
        break;
    }
  }

  private render(): void {
    if (this.disposed) return;
    this.panel.webview.html = renderPanelHtml(this.state, this.callbacks.getResumeTimeoutMs());
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Renders the panel HTML from state. All CLI and agent text is escaped; actions depend on the failure kind. */
export function renderPanelHtml(state: PanelState, resumeTimeoutMs: number): string {
  const timeoutMinutes = Math.max(1, Math.round(resumeTimeoutMs / 60_000));
  const isBusy = state.phase === "running" || state.phase === "resuming" || state.phase === "hydrating";

  const entriesHtml = state.entries
    .map((entry) => {
      const heading =
        entry.kind === "summary"
          ? `Final Summary — ${entry.agent}`
          : entry.kind === "ask"
            ? `Response ${entry.index} — ${entry.agent} (${entry.role})`
            : `Turn ${entry.index} — ${entry.agent} (${entry.role})`;
      return `<section class="entry entry-${entry.kind}">
        <div class="entry-header">${escapeHtml(heading)}</div>
        <pre class="entry-body">${escapeHtml(entry.content)}</pre>
      </section>`;
    })
    .join("\n");

  let actionsHtml = "";
  if (isBusy) {
    actionsHtml = `<button class="btn secondary" data-cmd="cancel">Cancel</button>`;
  } else if (state.phase === "failed" && state.failure) {
    const f = state.failure;
    if (f.isDrift) {
      actionsHtml = `<button class="btn primary" data-cmd="start-new">Start new with same settings</button>`;
    } else if (f.isUntrusted) {
      actionsHtml = `<button class="btn primary" data-cmd="trust-config">Review &amp; Trust Config</button>`;
    } else if (f.canResume && f.isTimeout) {
      actionsHtml = `
        <button class="btn primary" data-cmd="resume">Resume</button>
        <button class="btn secondary" data-cmd="resume-extended">Resume (${timeoutMinutes}m timeout)</button>
      `;
    } else if (f.canResume) {
      actionsHtml = `<button class="btn primary" data-cmd="resume">Resume</button>`;
    } else {
      actionsHtml = `<button class="btn secondary" data-cmd="start-new">Start new session</button>`;
    }
  } else if (state.phase === "cancelled") {
    actionsHtml = `
      ${state.checkpointId ? `<button class="btn secondary" data-cmd="resume">Resume</button>` : ""}
      <button class="btn secondary" data-cmd="start-new">Start new</button>
    `;
  } else if (state.phase === "completed" && state.outputPath) {
    actionsHtml = `<button class="btn secondary" data-cmd="open-output">Open Markdown Export</button>`;
  }

  const failureBanner = state.failure
    ? `<div class="banner banner-${state.phase === "cancelled" ? "warn" : "error"}">
        <strong>${escapeHtml(state.phase === "cancelled" ? "Cancelled" : `Error (${state.failure.code})`)}</strong>
        <div>${escapeHtml(state.failure.message)}</div>
      </div>`
    : "";

  const activeBanner = state.activeAgent
    ? `<div class="banner banner-info">${escapeHtml(state.activeAgent.label)}: waiting for ${escapeHtml(state.activeAgent.agent)} (${escapeHtml(state.activeAgent.role)})…</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 16px; line-height: 1.5; }
  .header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 10px; margin-bottom: 14px; }
  .badge { font-size: 11px; text-transform: uppercase; padding: 2px 8px; border-radius: 10px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .meta { font-size: 12px; color: var(--vscode-descriptionForeground); margin-bottom: 12px; }
  .entry { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 10px 12px; margin-bottom: 12px; }
  .entry-summary { border-color: var(--vscode-focusBorder); }
  .entry-header { font-weight: 600; margin-bottom: 6px; }
  .entry-body { white-space: pre-wrap; font-family: inherit; margin: 0; }
  .banner { padding: 10px 12px; border-radius: 6px; margin: 12px 0; }
  .banner-error { background: var(--vscode-inputValidation-errorBackground); border: 1px solid var(--vscode-inputValidation-errorBorder); }
  .banner-warn { background: var(--vscode-inputValidation-warningBackground); border: 1px solid var(--vscode-inputValidation-warningBorder); }
  .banner-info { background: var(--vscode-inputValidation-infoBackground); border: 1px solid var(--vscode-inputValidation-infoBorder); }
  .actions { display: flex; gap: 8px; margin-top: 12px; }
  .btn { padding: 6px 14px; border-radius: 4px; border: 1px solid transparent; cursor: pointer; font-size: 13px; }
  .btn.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  .btn.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
</style>
</head>
<body>
  <div class="header">
    <h2>${escapeHtml(state.topic || "Palabre")}</h2>
    <span class="badge">${escapeHtml(state.phase)}</span>
  </div>
  <div class="meta">
    Mode: <strong>${escapeHtml(state.mode)}</strong>
    ${state.checkpointId ? ` · Checkpoint: <code>${escapeHtml(state.checkpointId)}</code>` : ""}
  </div>
  ${entriesHtml}
  ${activeBanner}
  ${failureBanner}
  <div class="actions">${actionsHtml}</div>
  <script>
    const vscode = acquireVsCodeApi();
    document.querySelectorAll("button[data-cmd]").forEach((btn) => {
      btn.addEventListener("click", () => {
        vscode.postMessage({ command: btn.getAttribute("data-cmd") });
      });
    });
  </script>
</body>
</html>`;
}
