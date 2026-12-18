# Palabre VS Code / Cursor Extension (`dadandlad.palabre`)

Clean, English-only VS Code and Cursor client for the [DadandLad/Palabre](https://github.com/DadandLad/Palabre) fork CLI, built strictly against the public NDJSON v1 and checkpoint/resume CLI contracts.

## Features

- **Palabre view in the Activity Bar**, like Claude Code and Codex. The title bar has History, Settings and New session. Below the home screen (logo, ideas) is a composer with a **Debate / Chat / Ask** switch, a Subject box (Enter runs, Shift+Enter adds a line), agent pickers with swap (Ask: pick any agents), **Add context** (`+`), **Roles (advanced)**, a Turns stepper and Send/Stop. Turns, summaries and chat replies stream into the same view. A failed run shows **Resume** / **Resume (10m timeout)** in place. Chat has Consult and End chat. A finished run offers **Open export .md**.
- **Automatic checkpointing**: Every `New Debate` and `New Ask` run passes `--checkpoint --renderer ndjson`.
- **In-panel & cold Resume**:
  - Preserves rendered turns `1..N` across the resumed `start` event.
  - Hydrates saved transcripts via `palabre sessions show <id> --json` on cold resume from History.
  - Offers **Resume** and **Resume (10m timeout)** (`--timeout-ms 600000`) on timeout/abort failures without mutating `palabre.config.json`.
- **Error-code routing**:
  - `context_changed` / `config_changed` / `config_missing` → explains drift + **Start new with same settings**.
  - `config_untrusted` → explicit review & trust flow.
  - `cancelled` (exit `130`) → neutral side-by-side **Resume** and **Start new**.
- **Opt-in context files**: No implicit active-editor file attachment (so editing files in Cursor does not break Resume).
- **Doctor & Git hygiene**: Checks CLI version, `sessions --json`, upstream `JuReyms.palabre-vscode` conflict, and offers adding `.palabre/sessions/` (never `.palabre/`) to `git rev-parse --git-path info/exclude`.

## Panel State Flow

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> running : New Debate / Ask (--checkpoint --renderer ndjson)
    idle --> hydrating : Cold Resume (sessions show <id> --json)
    hydrating --> resuming : Pre-render saved turns 1..N
    running --> completed : NDJSON done (exit 0)
    running --> failed : NDJSON error / non-zero exit
    running --> cancelled : Cancel / Dispose (SIGTERM -> exit 130)
    failed --> resuming : Resume / Resume (10m timeout)
    cancelled --> resuming : Resume (secondary CTA)
    failed --> running : Start new with same settings (on drift)
    resuming --> completed : NDJSON done (appends remaining turns + summary)
    resuming --> failed : NDJSON error (code-routed CTA)
```

## Commands (`dadandlad.palabre.*`)

- `Palabre: New Session` (`dadandlad.palabre.newSession`, title bar pencil)
- `Palabre: New Debate` (`dadandlad.palabre.newDebate`)
- `Palabre: New Ask` (`dadandlad.palabre.newAsk`)
- `Palabre: New Chat` (`dadandlad.palabre.newChat`)
- `Palabre: History` (`dadandlad.palabre.sessions`, title bar clock)
- `Palabre: Show Status` (`dadandlad.palabre.showStatus`)
- `Palabre: Run Doctor` (`dadandlad.palabre.runDoctor`)
- `Palabre: Settings` (`dadandlad.palabre.configure`, title bar gear)

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `dadandlad.palabre.path` | `""` | Explicit path to the `palabre` CLI binary (overrides login-shell `PATH` lookup). |
| `dadandlad.palabre.resumeTimeoutMs` | `600000` | Runtime `--timeout-ms` override used by **Resume (10m timeout)**. |
| `dadandlad.palabre.minCliVersion` | `"0.24.0"` | Minimum required Palabre fork CLI version (first fork release with the PAL-10 contracts). |

## Development

The extension lives in `packages/vscode/` of the fork, as a standalone package outside the CLI's npm `files`.

```bash
cd packages/vscode
pnpm install
pnpm test
pnpm package
```

Build, sideload into Cursor, and the Acceptance #6 resume check: [docs/sideloading.md](docs/sideloading.md).

See [docs/sideloading.md](docs/sideloading.md) for building `.vsix`, sideloading into Cursor/VS Code, and disabling `JuReyms.palabre-vscode`.
