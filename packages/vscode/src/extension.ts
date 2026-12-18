/** @file Extension entry point: the Palabre view in the Activity Bar, the `dadandlad.palabre.*` commands, and stopping every child `palabre` process on deactivate. */
import * as vscode from "vscode";
import { PalabreChatViewProvider } from "./chatView";
import { addSessionsToGitExclude, runDoctorChecks } from "./doctor";
import { resolveCliEnv, resolveLoginPath, verifyCliVersion } from "./env";
import { PalabreRunner } from "./runner";

let cachedLoginPath: string | undefined;
let activeRunner: PalabreRunner | null = null;
let view: PalabreChatViewProvider | null = null;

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

/** Trusting a config is a human decision: always behind a modal confirmation. */
async function confirmAndTrust(runner: PalabreRunner, cwd: string): Promise<void> {
  const confirm = await vscode.window.showWarningMessage(
    `Trust the Palabre config used in ${cwd}? Only trust configs you have reviewed.`,
    { modal: true },
    "Trust Config"
  );
  if (confirm === "Trust Config") {
    await runner.trustConfig(cwd);
    vscode.window.showInformationMessage("Palabre config trusted. You can now resume or start again.");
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

/** Registers the Palabre view and commands, and warms the login PATH in the background. */
export function activate(context: vscode.ExtensionContext): void {
  void resolveLoginPath().then((p) => {
    cachedLoginPath = p;
  });

  view = new PalabreChatViewProvider({
    ensureRunner: async () => {
      const { runner, version } = await ensureRunner();
      return { runner, version };
    },
    pickCwd: pickWorkspaceCwd,
    getResumeTimeoutMs: () => getConfig().resumeTimeoutMs,
    confirmAndTrust,
    runDoctor: doctorCommand,
    extensionUri: context.extensionUri,
    memento: context.globalState
  });

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(PalabreChatViewProvider.viewId, view, {
      webviewOptions: { retainContextWhenHidden: true }
    }),
    vscode.commands.registerCommand("dadandlad.palabre.newSession", () => view?.newSession()),
    vscode.commands.registerCommand("dadandlad.palabre.newDebate", () => view?.newSession("debate")),
    vscode.commands.registerCommand("dadandlad.palabre.newAsk", () => view?.newSession("ask")),
    vscode.commands.registerCommand("dadandlad.palabre.newChat", () => view?.newSession("chat")),
    vscode.commands.registerCommand("dadandlad.palabre.sessions", () => view?.showHistory()),
    vscode.commands.registerCommand("dadandlad.palabre.showStatus", () => showStatusCommand()),
    vscode.commands.registerCommand("dadandlad.palabre.runDoctor", () => doctorCommand()),
    vscode.commands.registerCommand("dadandlad.palabre.configure", () =>
      vscode.commands.executeCommand("workbench.action.openSettings", "dadandlad.palabre")
    )
  );
}

/** Sends SIGTERM (then SIGKILL) to every running `palabre` child so checkpoints are saved as cancelled. */
export async function deactivate(): Promise<void> {
  await view?.dispose();
  if (activeRunner) {
    await activeRunner.disposeAll();
    activeRunner = null;
  }
}
