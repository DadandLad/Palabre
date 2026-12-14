/** @file Activity Bar sidebar view provider: refreshes the session list and forwards clicks to the extension, which runs them through the same functions as the commands. */
import * as vscode from "vscode";
import { renderSidebarHtml, type SidebarFolder, type SidebarMessage, type SidebarState } from "./sidebarHtml";

export type { SidebarFolder, SidebarMessage } from "./sidebarHtml";

/** What the sidebar asks the extension to do. */
export interface SidebarActions {
  listFolders: () => Promise<{ folders: SidebarFolder[]; cliError?: string }>;
  run: (message: SidebarMessage, folder?: SidebarFolder) => Promise<void>;
  getResumeTimeoutMs: () => number;
}

/** Webview view provider behind the Palabre Activity Bar icon. */
export class PalabreSidebarProvider implements vscode.WebviewViewProvider {
  static readonly viewId = "dadandlad.palabre.sidebar";

  private view: vscode.WebviewView | undefined;
  private state: SidebarState;

  constructor(private readonly actions: SidebarActions) {
    this.state = { loading: true, folders: [], resumeTimeoutMs: actions.getResumeTimeoutMs() };
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.onDidReceiveMessage((msg: SidebarMessage) => {
      void this.handle(msg);
    });
    view.onDidChangeVisibility(() => {
      if (view.visible) void this.refresh();
    });
    this.render();
    void this.refresh();
  }

  /** Re-reads `sessions --json` for every workspace folder. Safe to call when the view is closed. */
  async refresh(): Promise<void> {
    if (!this.view) return;
    this.state = { ...this.state, loading: true, resumeTimeoutMs: this.actions.getResumeTimeoutMs() };
    this.render();
    try {
      const { folders, cliError } = await this.actions.listFolders();
      this.state = { ...this.state, loading: false, folders, cliError };
    } catch (err) {
      this.state = { ...this.state, loading: false, folders: [], cliError: err instanceof Error ? err.message : String(err) };
    }
    this.render();
  }

  private async handle(msg: SidebarMessage): Promise<void> {
    if (msg.command === "refresh") {
      await this.refresh();
      return;
    }
    const folder = "folder" in msg ? this.state.folders[msg.folder] : undefined;
    if ("folder" in msg && !folder) return;
    try {
      await this.actions.run(msg, folder);
    } catch (err) {
      vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  private render(): void {
    if (this.view) this.view.webview.html = renderSidebarHtml(this.state);
  }
}
