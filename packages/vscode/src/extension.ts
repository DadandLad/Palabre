/** @file Extension entry point: registers the `dadandlad.palabre.*` commands and stops every child `palabre` process on deactivate. */
import * as vscode from "vscode";
import path from "node:path";
import { addSessionsToGitExclude, runDoctorChecks } from "./doctor";
import { resolveCliEnv, resolveLoginPath, verifyCliVersion } from "./env";
import { PalabrePanel, type PanelCallbacks } from "./panel";
import { PalabreRunner } from "./runner";
import type { OrchestrationMode, SessionInventoryValid } from "./types";

let cachedLoginPath: string | undefined;
let activeRunner: PalabreRunner | null = null;

function getConfig() {
  const cfg = vscode.workspace.getConfiguration("dadandlad.palabre");
  return {
    path: cfg.get<string>("path", ""),
    resumeTimeoutMs: cfg.get<number>("resumeTimeoutMs", 600_000),
    minCliVersion: cfg.get<string>("minCliVersion", "0.24.0")
  };
}

/** Resolve explicit WorkspaceFolder cwd (block if none; prompt if multi-root). */
async function pickWorkspaceCwd(): Promise<string | null> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    vscode.window.showErrorMessage("Open a workspace folder before running Palabre.");
    return null;
  }
  if (folders.length === 1) {
    return folders[0].uri.fsPath;
  }
  const picked = await vscode.window.showWorkspaceFolderPick({
    placeHolder: "Select workspace folder for Palabre session"
  });
  return picked ? picked.uri.fsPath : null;
}

async function ensureRunner(): Promise<{ runner: PalabreRunner; bin: string; env: NodeJS.ProcessEnv; version: string }> {
  const cfg = getConfig();
  if (!cachedLoginPath) {
    cachedLoginPath = await resolveLoginPath();
  }
  const resolved = await resolveCliEnv(cfg.path, cachedLoginPath);
  const versionCheck = await verifyCliVersion(resolved.bin, resolved.env, cfg.minCliVersion);
  if (!versionCheck.ok || !versionCheck.version) {
    throw new Error(versionCheck.reason ?? `Palabre CLI does not meet minimum version ${cfg.minCliVersion}.`);
  }
  if (!activeRunner) {
    activeRunner = new PalabreRunner(resolved.bin, resolved.env);
  }
  return { runner: activeRunner, bin: resolved.bin, env: resolved.env, version: versionCheck.version };
}

/**
 * Panel callbacks shared by new runs and cold resumes.
 * Trusting a config is a human decision: always behind a modal confirmation.
 */
function panelCallbacks(runner: PalabreRunner): PanelCallbacks {
  return {
    getResumeTimeoutMs: () => getConfig().resumeTimeoutMs,
    onTrustConfig: async (dir) => {
      const confirm = await vscode.window.showWarningMessage(
        `Trust Palabre config in ${dir}? Only trust configs you have reviewed.`,
        { modal: true },
        "Trust Config"
      );
      if (confirm === "Trust Config") {
        await runner.trustConfig(dir);
        vscode.window.showInformationMessage("Palabre config trusted. You can now retry or resume.");
      }
    }
  };
}

async function promptOptionalFiles(cwd: string): Promise<string[]> {
  const choice = await vscode.window.showQuickPick(
    [
      { label: "No context files (recommended)", value: "none", detail: "Editing workspace files will not block Resume." },
      { label: "Attach files…", value: "pick", detail: "Warning: editing attached files blocks Palabre Resume." }
    ],
    { placeHolder: "Attach context files? (Opt-in only)" }
  );
  if (!choice || choice.value === "none") {
    return [];
  }
  const uris = await vscode.window.showOpenDialog({
    canSelectMany: true,
    defaultUri: vscode.Uri.file(cwd),
    openLabel: "Attach to Palabre"
  });
  if (!uris || uris.length === 0) return [];
  return uris.map((u) => path.relative(cwd, u.fsPath));
}

async function startModeCommand(mode: OrchestrationMode): Promise<void> {
  const cwd = await pickWorkspaceCwd();
  if (!cwd) return;

  const topic = await vscode.window.showInputBox({
    prompt: mode === "debate" ? "Debate topic" : "Ask question",
    placeHolder: "Enter the topic or question for Palabre"
  });
  if (!topic?.trim()) return;

  let turns: number | undefined;
  if (mode === "debate") {
    const turnsInput = await vscode.window.showInputBox({
      prompt: "Number of turns (leave empty for config default)",
      placeHolder: "4",
      validateInput: (v) => (!v.trim() || (/^\d+$/.test(v.trim()) && Number(v) > 0) ? null : "Enter a positive integer")
    });
    if (turnsInput === undefined) return;
    if (turnsInput.trim()) turns = Number(turnsInput.trim());
  }

  const files = await promptOptionalFiles(cwd);

  try {
    const { runner } = await ensureRunner();
    const panel = new PalabrePanel(cwd, runner, panelCallbacks(runner));
    await panel.startNew({ mode, topic: topic.trim(), turns, files });
  } catch (err) {
    vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
  }
}

async function sessionsCommand(): Promise<void> {
  const cwd = await pickWorkspaceCwd();
  if (!cwd) return;

  try {
    const { runner } = await ensureRunner();
    const sessions = await runner.listSessions(cwd);
    if (sessions.length === 0) {
      vscode.window.showInformationMessage("No Palabre checkpoints found in this workspace.");
      return;
    }

    const items = sessions.map((s) => {
      if (!s.valid) {
        return {
          label: `$(warning) ${s.id}`,
          description: `invalid · ${s.warning}`,
          detail: s.updatedAt,
          entry: s
        };
      }
      return {
        label: `${s.resumable ? "$(debug-restart)" : "$(check)"} ${s.topic}`,
        description: `${s.status} · ${s.mode} · ${s.responses} responses · next: ${s.nextPhase ?? "done"}`,
        detail: `${s.id} · updated ${s.updatedAt}`,
        entry: s
      };
    });

    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: "Select a Palabre checkpoint session"
    });
    if (!picked) return;

    const actions: Array<{ label: string; value: "resume" | "resume-extended" | "delete" }> = [];
    if (picked.entry.valid && picked.entry.resumable) {
      actions.push({ label: "Resume", value: "resume" });
      actions.push({
        label: `Resume (${Math.max(1, Math.round(getConfig().resumeTimeoutMs / 60_000))}m timeout)`,
        value: "resume-extended"
      });
    }
    actions.push({ label: "Delete checkpoint", value: "delete" });

    const action = await vscode.window.showQuickPick(actions, {
      placeHolder: `Action for session ${picked.entry.id}`
    });
    if (!action) return;

    if (action.value === "delete") {
      await runner.deleteSession(cwd, picked.entry.id);
      vscode.window.showInformationMessage(`Deleted checkpoint ${picked.entry.id}.`);
      return;
    }

    const validEntry = picked.entry as SessionInventoryValid;
    if (validEntry.status === "running") {
      const proceed = await vscode.window.showWarningMessage(
        `Session ${validEntry.id} is marked "running". Another terminal may still be writing to it. Resume anyway?`,
        { modal: true },
        "Resume Anyway"
      );
      if (proceed !== "Resume Anyway") return;
    }

    const panel = new PalabrePanel(cwd, runner, panelCallbacks(runner));
    const timeoutMs = action.value === "resume-extended" ? getConfig().resumeTimeoutMs : undefined;
    await panel.coldResume(validEntry.id, timeoutMs);
  } catch (err) {
    vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
  }
}

async function doctorCommand(): Promise<void> {
  const cwd = await pickWorkspaceCwd();
  if (!cwd) return;

  try {
    const cfg = getConfig();
    if (!cachedLoginPath) {
      cachedLoginPath = await resolveLoginPath();
    }
    const resolved = await resolveCliEnv(cfg.path, cachedLoginPath);
    const report = await runDoctorChecks(cwd, resolved.bin, resolved.env, cfg.minCliVersion);
    const upstreamInstalled = vscode.extensions.getExtension("JuReyms.palabre-vscode");

    const lines = [
      `CLI Binary: ${report.cliBin}`,
      `CLI Version: ${report.versionCheck.version ?? "unknown"} (min ${report.versionCheck.minVersion}) — ${report.versionCheck.ok ? "OK" : report.versionCheck.reason}`,
      `Sessions JSON: ${report.sessionsSupported ? "OK" : "Unavailable"}`,
      `Git Exclude (.palabre/sessions/): ${!report.gitExclude.inGitRepo ? "Not a Git repo" : report.gitExclude.sessionsExcluded ? "Excluded" : "Not excluded"}`
    ];
    if (upstreamInstalled) {
      lines.push("Warning: Upstream extension 'JuReyms.palabre-vscode' is also installed. Disable it to avoid confusion.");
    }

    const output = vscode.window.createOutputChannel("Palabre Doctor");
    output.clear();
    output.appendLine(lines.join("\n"));
    output.show(true);

    if (report.gitExclude.inGitRepo && !report.gitExclude.sessionsExcluded) {
      const choice = await vscode.window.showInformationMessage(
        "Add '.palabre/sessions/' to this repository's local Git info/exclude? (Leaves .gitignore untouched.)",
        "Add to info/exclude",
        "Skip"
      );
      if (choice === "Add to info/exclude") {
        const excludePath = await addSessionsToGitExclude(cwd);
        vscode.window.showInformationMessage(`Added '.palabre/sessions/' to ${excludePath}`);
      }
    }
  } catch (err) {
    vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
  }
}

async function showStatusCommand(): Promise<void> {
  try {
    const { bin, version } = await ensureRunner();
    vscode.window.showInformationMessage(`Palabre CLI ${version} ready (${bin}).`);
  } catch (err) {
    vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
  }
}

/** Warms the login PATH in the background and registers the commands. */
export function activate(context: vscode.ExtensionContext): void {
  // Warm login PATH once in background without blocking activation.
  void resolveLoginPath().then((p) => {
    cachedLoginPath = p;
  });

  context.subscriptions.push(
    vscode.commands.registerCommand("dadandlad.palabre.newDebate", () => startModeCommand("debate")),
    vscode.commands.registerCommand("dadandlad.palabre.newAsk", () => startModeCommand("ask")),
    vscode.commands.registerCommand("dadandlad.palabre.sessions", () => sessionsCommand()),
    vscode.commands.registerCommand("dadandlad.palabre.showStatus", () => showStatusCommand()),
    vscode.commands.registerCommand("dadandlad.palabre.runDoctor", () => doctorCommand()),
    vscode.commands.registerCommand("dadandlad.palabre.configure", () =>
      vscode.commands.executeCommand("workbench.action.openSettings", "dadandlad.palabre")
    )
  );
}

/** Sends SIGTERM (then SIGKILL) to every running `palabre` child so checkpoints are saved as cancelled. */
export async function deactivate(): Promise<void> {
  if (activeRunner) {
    await activeRunner.disposeAll();
    activeRunner = null;
  }
}
