# Building & Sideloading into Cursor / VS Code

## 1. Prerequisites

- Node.js 20+
- pnpm 10
- Palabre fork CLI (`@dadandlad/palabre`) **0.24.0 or later**. That is the first fork release with the PAL-10 contracts: `checkpointId` on NDJSON `start`, structured pre-run NDJSON error codes, `palabre sessions show <id> --json`, and `--timeout-ms <ms>`. Upstream `palabre` 0.23.0 lacks them, and the extension refuses to run against it.

Install the fork CLI from a checkout:

```bash
cd ~/git/github/Palabre
pnpm install
pnpm build
npm install -g .
palabre --version   # 0.24.0
```

## 2. Disable Upstream Extension

To avoid duplicate commands or confusion, disable or uninstall the upstream Marketplace package:

```bash
cursor --uninstall-extension JuReyms.palabre-vscode
# or disable it in Cursor Extensions view
```

`dadandlad.palabre` uses distinct command and configuration prefixes (`dadandlad.palabre.*`), so it will not collide with `JuReyms.palabre-vscode`, and `Palabre: Run Doctor` warns if the upstream extension is still active.

## 3. Package `.vsix`

```bash
cd ~/git/github/Palabre/packages/vscode
pnpm install
pnpm test
pnpm package
```

This produces `palabre-<version>.vsix` (for example `palabre-0.3.0.vsix`) in `packages/vscode/`.

## 4. Sideload into Cursor or VS Code

```bash
cursor --install-extension ./palabre-0.3.0.vsix
# or for VS Code:
code --install-extension ./palabre-0.3.0.vsix
```

If you start Cursor through a wrapper with `--extensions-dir` (for example a per-profile launcher), install with that same wrapper, or with `/Applications/Cursor.app/Contents/Resources/app/bin/cursor` for the default `~/.cursor/extensions`. The folder the running Cursor reads is the one that counts.

Reload the window. The Palabre icon appears in the Activity Bar. Then run **Palabre: Run Doctor** from the Command Palette to verify:
1. CLI binary resolution (or set `dadandlad.palabre.path` if using a local build).
2. Fork CLI version and `sessions --json` support.
3. `.palabre/sessions/` exclusion in `.git/info/exclude` (works in git worktrees without touching `.gitignore`).

## 5. Deterministic Resume-on-Summary-Timeout Verification (PAL-10 Acceptance #6)

1. In your workspace `palabre.config.json`, temporarily set `"timeoutMs": 500` on `ollama-local` (used only as `summaryAgent`), and trust the config (`palabre config --trust-config`).
2. Run **Palabre: New Debate** with 2 turns and no attached files.
3. Turns 1 and 2 complete; the summary phase deterministically aborts with `"This operation was aborted"`.
4. Click **Resume (10m timeout)** in the panel.
5. Verify the extension runs `palabre resume <id> --yes --renderer ndjson --timeout-ms 600000`, preserves Turns 1–2 in the panel without re-invoking the debate agents, and completes the final summary.
