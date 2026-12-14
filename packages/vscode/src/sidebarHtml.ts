/** @file Sidebar HTML and message types, free of the `vscode` module so unit tests can render it. All CLI text is escaped. */
import type { SessionInventoryEntry } from "./types";

/** Checkpoints for one workspace folder, or the error from listing them. */
export interface SidebarFolder {
  name: string;
  cwd: string;
  sessions: SessionInventoryEntry[];
  error?: string;
}

/** Everything the sidebar HTML needs. */
export interface SidebarState {
  loading: boolean;
  /** Set when the CLI cannot be used at all (not found, too old). */
  cliError?: string;
  folders: SidebarFolder[];
  resumeTimeoutMs: number;
}

/** A click in the sidebar, sent from the webview. `folder` indexes `SidebarState.folders`. */
export type SidebarMessage =
  | { command: "new-debate" | "new-ask" | "doctor" | "refresh" }
  | { command: "resume" | "resume-extended" | "open" | "delete"; folder: number; id: string };

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function relativeTime(iso: string, now: number): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return iso;
  const minutes = Math.round((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function sessionHtml(entry: SessionInventoryEntry, folder: number, timeoutMinutes: number, now: number): string {
  const id = escapeHtml(entry.id);
  if (!entry.valid) {
    return `<li class="session invalid">
      <div class="topic">${id}</div>
      <div class="meta">Unreadable checkpoint · ${escapeHtml(entry.warning)}</div>
      <div class="row"><button class="link" data-cmd="delete" data-folder="${folder}" data-id="${id}">Delete</button></div>
    </li>`;
  }
  const next = entry.nextPhase ? `next: ${entry.nextPhase}` : "done";
  const resume = entry.resumable
    ? `<button class="link primary" data-cmd="resume" data-folder="${folder}" data-id="${id}">Resume</button>
       <button class="link" data-cmd="resume-extended" data-folder="${folder}" data-id="${id}">Resume (${timeoutMinutes}m timeout)</button>`
    : "";
  return `<li class="session status-${escapeHtml(entry.status)}">
    <div class="topic" title="${escapeHtml(entry.topic)}">${escapeHtml(entry.topic)}</div>
    <div class="meta"><span class="status">${escapeHtml(entry.status)}</span> · ${escapeHtml(entry.mode)} · ${entry.responses} responses · ${escapeHtml(next)} · ${escapeHtml(relativeTime(entry.updatedAt, now))}</div>
    <div class="row">
      ${resume}
      <button class="link" data-cmd="open" data-folder="${folder}" data-id="${id}">Open</button>
      <button class="link" data-cmd="delete" data-folder="${folder}" data-id="${id}">Delete</button>
    </div>
  </li>`;
}

/** Renders the sidebar. Pure, so tests can check it without VS Code. All CLI text is escaped. */
export function renderSidebarHtml(state: SidebarState, now: number = Date.now()): string {
  const timeoutMinutes = Math.max(1, Math.round(state.resumeTimeoutMs / 60_000));
  const showFolderNames = state.folders.length > 1;

  let body: string;
  if (state.cliError) {
    body = `<div class="banner error">${escapeHtml(state.cliError)}</div>
      <p class="hint">Set <code>dadandlad.palabre.path</code> or install the fork CLI, then run Doctor.</p>`;
  } else if (state.loading && state.folders.length === 0) {
    body = `<p class="hint">Loading sessions…</p>`;
  } else if (state.folders.length === 0) {
    body = `<p class="hint">Open a folder to see its Palabre sessions.</p>`;
  } else {
    body = state.folders
      .map((folder, index) => {
        const heading = showFolderNames ? `<h3>${escapeHtml(folder.name)}</h3>` : "";
        if (folder.error) return `${heading}<div class="banner error">${escapeHtml(folder.error)}</div>`;
        if (folder.sessions.length === 0) return `${heading}<p class="hint">No sessions yet. Start a Debate or Ask; each one is saved so it can be resumed.</p>`;
        return `${heading}<ul>${folder.sessions.map((s) => sessionHtml(s, index, timeoutMinutes, now)).join("\n")}</ul>`;
      })
      .join("\n");
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';" />
<style>
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 8px 12px; }
  .actions { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
  .btn { flex: 1 1 auto; padding: 4px 10px; border: 1px solid transparent; border-radius: 2px; cursor: pointer; font-family: inherit; }
  .btn.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  .btn.primary:hover { background: var(--vscode-button-hoverBackground); }
  .btn.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  h2, h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--vscode-descriptionForeground); margin: 12px 0 6px; font-weight: 600; }
  ul { list-style: none; padding: 0; margin: 0; }
  .session { padding: 6px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  .topic { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meta { font-size: 11px; color: var(--vscode-descriptionForeground); margin: 2px 0 4px; }
  .status-failed .status, .status-running .status { color: var(--vscode-errorForeground); }
  .status-cancelled .status { color: var(--vscode-editorWarning-foreground); }
  .row { display: flex; gap: 10px; flex-wrap: wrap; }
  .link { background: none; border: none; padding: 0; cursor: pointer; color: var(--vscode-textLink-foreground); font-family: inherit; font-size: 12px; }
  .link.primary { font-weight: 600; }
  .link:hover { text-decoration: underline; }
  .hint { color: var(--vscode-descriptionForeground); }
  .banner.error { padding: 6px 8px; border-radius: 2px; background: var(--vscode-inputValidation-errorBackground); border: 1px solid var(--vscode-inputValidation-errorBorder); }
</style>
</head>
<body>
  <div class="actions">
    <button class="btn primary" data-cmd="new-debate">New Debate</button>
    <button class="btn primary" data-cmd="new-ask">New Ask</button>
    <button class="btn secondary" data-cmd="doctor">Doctor</button>
  </div>
  <h2>Sessions${state.loading && state.folders.length > 0 ? " · refreshing…" : ""}</h2>
  ${body}
  <script>
    const vscode = acquireVsCodeApi();
    document.querySelectorAll("button[data-cmd]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const msg = { command: btn.getAttribute("data-cmd") };
        if (btn.hasAttribute("data-folder")) {
          msg.folder = Number(btn.getAttribute("data-folder"));
          msg.id = btn.getAttribute("data-id");
        }
        vscode.postMessage(msg);
      });
    });
  </script>
</body>
</html>`;
}
