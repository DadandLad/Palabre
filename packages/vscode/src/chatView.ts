/**
 * @file The Palabre view behind the Activity Bar icon: home screen, composer (Debate / Chat / Ask),
 * streamed transcript with Resume on failure, and the History list. The extension host owns every
 * process and the session state; the webview (`media/chatView.js`) only renders what it is sent and
 * posts the user's clicks back.
 */
import * as vscode from "vscode";
import path from "node:path";
import { createInitialState, reducePanelState, type PanelAction } from "./reducer";
import type { ActiveRunHandle, PalabreRunner, StreamHandlers } from "./runner";
import type {
  AgentCatalog,
  ChatStartParams,
  PanelState,
  SessionInventoryEntry,
  SessionMode,
  StartRunParams
} from "./types";
import { validateRunRequest, type RunRequest } from "./composer";

/** What the view needs from the extension (CLI discovery, settings, trust). */
export interface ChatViewDeps {
  ensureRunner: () => Promise<{ runner: PalabreRunner; version: string }>;
  pickCwd: () => Promise<string | null>;
  getResumeTimeoutMs: () => number;
  confirmAndTrust: (runner: PalabreRunner, cwd: string) => Promise<void>;
  runDoctor: () => Promise<void>;
  extensionUri: vscode.Uri;
  memento: vscode.Memento;
}

/** Composer choices remembered between sessions. */
export interface ComposerPrefs {
  mode: SessionMode;
  agentA?: string;
  agentB?: string;
  askAgents?: string[];
  chatAgent?: string;
  turns: number;
}

type Screen = "composer" | "history";

/** Messages the webview posts. Anything else is ignored. */
type InboundMessage =
  | { command: "ready" }
  | { command: "run"; request: RunRequest }
  | { command: "cancel" }
  | { command: "chat-send"; text: string }
  | { command: "chat-consult"; agent: string }
  | { command: "chat-end" }
  | { command: "resume"; extended?: boolean }
  | { command: "start-same" }
  | { command: "trust-config" }
  | { command: "add-context" }
  | { command: "remove-context"; path: string }
  | { command: "open-export" }
  | { command: "history" }
  | { command: "back" }
  | { command: "new-session" }
  | { command: "settings" }
  | { command: "doctor" }
  | { command: "session-open"; id: string }
  | { command: "session-resume"; id: string; extended?: boolean }
  | { command: "session-delete"; id: string; label: string }
  | { command: "save-prefs"; prefs: ComposerPrefs };

const PREFS_KEY = "dadandlad.palabre.composerPrefs";

/** Webview view provider for the Palabre sidebar. One session at a time per view. */
export class PalabreChatViewProvider implements vscode.WebviewViewProvider {
  static readonly viewId = "dadandlad.palabre.sidebar";

  private view: vscode.WebviewView | undefined;
  private screen: Screen = "composer";
  private session: PanelState | null = null;
  private activeRun: ActiveRunHandle | null = null;
  private cwd: string | null = null;
  private context: string[] = [];
  private catalog: AgentCatalog | null = null;
  private version: string | null = null;
  private cliError: string | null = null;
  private history: { loading: boolean; sessions: SessionInventoryEntry[]; error?: string } = { loading: false, sessions: [] };
  private pendingMode: SessionMode | null = null;

  constructor(private readonly deps: ChatViewDeps) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.deps.extensionUri, "media");
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = this.shellHtml(view.webview, media);
    view.webview.onDidReceiveMessage((msg: InboundMessage) => {
      void this.handle(msg).catch((err: unknown) => {
        vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
      });
    });
    view.onDidDispose(() => {
      this.view = undefined;
    });
  }

  /** True while a Palabre process started from this view is running. */
  get isBusy(): boolean {
    return this.activeRun !== null;
  }

  /** Header "New session" and the New Debate / New Ask commands. */
  async newSession(mode?: SessionMode): Promise<void> {
    if (this.activeRun) {
      const stop = await vscode.window.showWarningMessage(
        "A Palabre session is running. Stop it and start a new one? It stays in History and can be resumed.",
        { modal: true },
        "Stop and Start New"
      );
      if (stop !== "Stop and Start New") return;
      await this.activeRun.cancel();
    }
    this.session = null;
    this.screen = "composer";
    this.context = [];
    if (mode) this.pendingMode = mode;
    await this.reveal();
    this.post();
  }

  /** Header "History" and the Sessions command. */
  async showHistory(): Promise<void> {
    await this.reveal();
    this.screen = "history";
    this.post();
    await this.loadHistory();
  }

  /** Stops the running process (deactivate, window close). */
  async dispose(): Promise<void> {
    await this.activeRun?.cancel();
  }

  private async reveal(): Promise<void> {
    if (!this.view) {
      await vscode.commands.executeCommand(`${PalabreChatViewProvider.viewId}.focus`);
    } else if (!this.view.visible) {
      this.view.show(true);
    }
  }

  private async handle(msg: InboundMessage): Promise<void> {
    switch (msg.command) {
      case "ready":
        this.post();
        await this.loadCatalog();
        return;
      case "run":
        return this.run(msg.request);
      case "cancel":
        await this.activeRun?.cancel();
        return;
      case "chat-send":
        if (msg.text.trim()) this.activeRun?.send?.({ type: "chat-send", content: msg.text.trim() });
        return;
      case "chat-consult":
        this.activeRun?.send?.({ type: "chat-consult", agent: msg.agent });
        return;
      case "chat-end":
        this.activeRun?.send?.({ type: "chat-end" });
        return;
      case "resume":
        return this.resumeCurrent(Boolean(msg.extended));
      case "start-same":
        return this.startSame();
      case "trust-config": {
        if (!this.cwd) return;
        const { runner } = await this.deps.ensureRunner();
        await this.deps.confirmAndTrust(runner, this.cwd);
        return;
      }
      case "add-context":
        return this.addContext();
      case "remove-context":
        this.context = this.context.filter((p) => p !== msg.path);
        this.post();
        return;
      case "open-export":
        if (this.session?.outputPath) {
          await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(this.session.outputPath));
        }
        return;
      case "history":
        return this.showHistory();
      case "back":
        this.screen = "composer";
        this.post();
        return;
      case "new-session":
        return this.newSession();
      case "settings":
        await vscode.commands.executeCommand("workbench.action.openSettings", "dadandlad.palabre");
        return;
      case "doctor":
        return this.deps.runDoctor();
      case "session-open":
        return this.openSaved(msg.id, "view");
      case "session-resume":
        return this.openSaved(msg.id, msg.extended ? "resume-extended" : "resume");
      case "session-delete":
        return this.deleteSaved(msg.id, msg.label);
      case "save-prefs":
        await this.deps.memento.update(PREFS_KEY, msg.prefs);
        return;
    }
  }

  private async loadCatalog(): Promise<void> {
    try {
      const { runner, version } = await this.deps.ensureRunner();
      this.version = version;
      const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
      this.catalog = await runner.listAgents(cwd);
      this.cliError = null;
    } catch (err) {
      this.cliError = err instanceof Error ? err.message : String(err);
    }
    this.post();
  }

  private async loadHistory(): Promise<void> {
    const cwd = this.cwd ?? (await this.deps.pickCwd());
    if (!cwd) {
      this.history = { loading: false, sessions: [], error: "Open a folder to see its sessions." };
      this.post();
      return;
    }
    this.cwd = cwd;
    this.history = { ...this.history, loading: true };
    this.post();
    try {
      const { runner } = await this.deps.ensureRunner();
      this.history = { loading: false, sessions: await runner.listSessions(cwd, 50) };
    } catch (err) {
      this.history = { loading: false, sessions: [], error: err instanceof Error ? err.message : String(err) };
    }
    this.post();
  }

  private dispatch(action: PanelAction): void {
    this.session = reducePanelState(this.session ?? createInitialState(), action);
    this.post();
  }

  private handlers(): StreamHandlers {
    return {
      onEvent: (event) => this.dispatch({ type: "ndjson", event }),
      onMalformedLine: (line) => this.dispatch({ type: "malformed-line", line }),
      onExit: (code, stderr) => {
        this.activeRun = null;
        this.dispatch({ type: "process-exit", code, stderr });
        if (this.screen === "history") void this.loadHistory();
      }
    };
  }

  private async run(request: RunRequest): Promise<void> {
    if (this.activeRun) {
      vscode.window.showWarningMessage("A Palabre session is already running. Stop it or wait for it to finish.");
      return;
    }
    const problem = validateRunRequest(request);
    if (problem) {
      vscode.window.showWarningMessage(problem);
      return;
    }
    const cwd = this.cwd ?? (await this.deps.pickCwd());
    if (!cwd) return;
    this.cwd = cwd;
    const { runner } = await this.deps.ensureRunner();
    const files = this.context.length > 0 ? [...this.context] : undefined;
    this.screen = "composer";

    if (request.mode === "chat") {
      const params: ChatStartParams = { topic: request.topic, agent: request.agentA!, role: request.roleA || undefined, files };
      this.dispatch({ type: "start-chat", params });
      this.activeRun = runner.startChat(cwd, params, this.handlers());
      // The topic is context only; send it as the first message so the agent answers it.
      this.activeRun.send?.({ type: "chat-send", content: request.topic });
      return;
    }

    const params: StartRunParams = {
      mode: request.mode,
      topic: request.topic,
      turns: request.mode === "debate" ? request.turns : undefined,
      agents: request.mode === "ask" ? request.askAgents : [request.agentA!, request.agentB!],
      files,
      roleA: request.mode === "debate" ? request.roleA || undefined : undefined,
      roleB: request.mode === "debate" ? request.roleB || undefined : undefined,
      askRole: request.mode === "ask" ? request.askRole || undefined : undefined
    };
    this.dispatch({ type: "start-new", params });
    this.activeRun = runner.startSession(cwd, params, this.handlers());
  }

  private async resumeCurrent(extended: boolean): Promise<void> {
    const id = this.session?.checkpointId;
    if (!id || !this.cwd || this.activeRun) return;
    const { runner } = await this.deps.ensureRunner();
    if (runner.isSessionActive(id)) {
      vscode.window.showWarningMessage(`Session ${id} is already running.`);
      return;
    }
    this.dispatch({ type: "start-resume", sessionId: id });
    this.activeRun = runner.resumeSession(this.cwd, id, extended ? this.deps.getResumeTimeoutMs() : undefined, this.handlers());
  }

  private async startSame(): Promise<void> {
    const s = this.session;
    if (!s || this.activeRun || !this.cwd) return;
    const { runner } = await this.deps.ensureRunner();
    if (s.lastChat) {
      this.dispatch({ type: "start-chat", params: s.lastChat });
      this.activeRun = runner.startChat(this.cwd, s.lastChat, this.handlers());
      this.activeRun.send?.({ type: "chat-send", content: s.lastChat.topic });
    } else if (s.lastParams) {
      this.dispatch({ type: "start-new", params: s.lastParams });
      this.activeRun = runner.startSession(this.cwd, s.lastParams, this.handlers());
    } else {
      // Opened from History: no launch settings to reuse, so go back to the composer with the topic.
      this.session = null;
      this.post({ prefillTopic: s.topic, prefillMode: s.mode });
    }
  }

  private async addContext(): Promise<void> {
    const cwd = this.cwd ?? (await this.deps.pickCwd());
    if (!cwd) return;
    this.cwd = cwd;
    const uris = await vscode.window.showOpenDialog({
      canSelectMany: true,
      defaultUri: vscode.Uri.file(cwd),
      openLabel: "Add to Palabre context"
    });
    if (!uris) return;
    for (const uri of uris) {
      const rel = path.relative(cwd, uri.fsPath);
      if (!rel.startsWith("..") && !this.context.includes(rel)) this.context.push(rel);
    }
    this.post();
  }

  private async openSaved(id: string, action: "view" | "resume" | "resume-extended"): Promise<void> {
    if (this.activeRun) {
      vscode.window.showWarningMessage("Stop the running session before opening another one.");
      return;
    }
    const cwd = this.cwd;
    if (!cwd) return;
    const { runner } = await this.deps.ensureRunner();
    const entry = this.history.sessions.find((s) => s.id === id);
    if (action !== "view" && entry?.valid && entry.status === "running") {
      const proceed = await vscode.window.showWarningMessage(
        `Session ${id} is marked "running". Another terminal may still be writing to it. Resume anyway?`,
        { modal: true },
        "Resume Anyway"
      );
      if (proceed !== "Resume Anyway") return;
    }
    this.screen = "composer";
    this.dispatch({ type: "start-hydrating", sessionId: id });
    try {
      const shown = await runner.showSession(cwd, id);
      this.dispatch({ type: "hydrated", session: shown.session, viewOnly: action === "view" });
    } catch (err) {
      this.dispatch({ type: "process-exit", code: 1, stderr: err instanceof Error ? err.message : String(err) });
      return;
    }
    if (action === "view") return;
    this.activeRun = runner.resumeSession(
      cwd,
      id,
      action === "resume-extended" ? this.deps.getResumeTimeoutMs() : undefined,
      this.handlers()
    );
  }

  private async deleteSaved(id: string, label: string): Promise<void> {
    if (!this.cwd) return;
    const confirm = await vscode.window.showWarningMessage(
      `Delete the Palabre session "${label}"? Its saved transcript is removed and it can no longer be resumed.`,
      { modal: true },
      "Delete"
    );
    if (confirm !== "Delete") return;
    const { runner } = await this.deps.ensureRunner();
    await runner.deleteSession(this.cwd, id);
    await this.loadHistory();
  }

  /** Sends the full view state; the webview re-renders from it (the composer keeps its own input). */
  private post(extra: Record<string, unknown> = {}): void {
    if (!this.view) return;
    const s = this.session;
    this.view.title = s ? s.topic.slice(0, 60) || "Palabre" : "New session";
    this.view.description = s ? s.mode : undefined;
    const pendingMode = this.pendingMode;
    this.pendingMode = null;
    void this.view.webview.postMessage({
      type: "state",
      screen: this.screen,
      session: s,
      busy: this.activeRun !== null,
      canChat: Boolean(this.activeRun?.send),
      context: this.context,
      catalog: this.catalog,
      cliError: this.cliError,
      version: this.version,
      history: this.history,
      prefs: this.deps.memento.get<ComposerPrefs>(PREFS_KEY) ?? null,
      resumeTimeoutMinutes: Math.max(1, Math.round(this.deps.getResumeTimeoutMs() / 60_000)),
      pendingMode,
      ...extra
    });
  }

  private shellHtml(webview: vscode.Webview, media: vscode.Uri): string {
    const nonce = Array.from({ length: 32 }, () => Math.floor(Math.random() * 36).toString(36)).join("");
    const css = webview.asWebviewUri(vscode.Uri.joinPath(media, "chatView.css"));
    const js = webview.asWebviewUri(vscode.Uri.joinPath(media, "chatView.js"));
    const logo = webview.asWebviewUri(vscode.Uri.joinPath(media, "palabre-wordmark.svg"));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<link rel="stylesheet" href="${css}" />
</head>
<body data-logo="${logo}">
  <div id="app"></div>
  <script nonce="${nonce}" src="${js}"></script>
</body>
</html>`;
  }
}
