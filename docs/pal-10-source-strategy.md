# PAL-10: VS Code / Cursor Extension Source Strategy

## Decision

**Option 3 — Clean client owned by DadandLad/Solaegis**, built strictly against the public Palabre CLI contracts (`--checkpoint`, `--renderer ndjson`, `sessions --json`, `sessions show <id> --json`, `sessions delete <id> --yes --json`, `resume <id> --yes --renderer ndjson [--timeout-ms <ms>]`).

Zero code is copied from the installed `JuReyms.palabre-vscode` `1.8.0` bundle (`~/.cursor/extensions/jureyms.palabre-vscode-1.8.0/dist/`).

## Provenance Check

- Installed upstream VSIX metadata (`package.json`): `JuReyms.palabre-vscode` `1.8.0`, `"license": "MIT"`, upstream repository `https://github.com/JuReyms/Palabre-vscode` returns HTTP 404.
- Commands exposed by `1.8.0`: `palabre.showStatus`, `palabre.runDoctor`, `palabre.newDebate`, `palabre.configure`.
- Fork extension: [`packages/vscode/`](../packages/vscode/) in this repository (publisher/ID `dadandlad.palabre`, command/setting namespace `dadandlad.palabre.*` so it never collides with `JuReyms.palabre-vscode`). It is not in the CLI's npm `files` allowlist, and a test asserts `npm pack` leaves it out.
- Build and Cursor sideload: [`packages/vscode/docs/sideloading.md`](../packages/vscode/docs/sideloading.md).
- The extension requires fork CLI `0.24.0` or later (`dadandlad.palabre.minCliVersion`), so it never runs against upstream `0.23.0`, which has no `checkpointId`.

## CLI Contract Additions (PAL-10)

1. `NdjsonRenderer.start()` includes `checkpointId: string | null`.
2. Pre-run validation errors under `--renderer ndjson` emit structured `{"v":1,"type":"error","code":"<stable_code>","message":"..."}` on `stdout` (`config_missing`, `config_changed`, `config_untrusted`, `context_changed`, `already_completed`, `invalid_checkpoint`, `unsupported_version`, `missing_agent`) and exit `1`.
3. `palabre sessions show <id> --json` returns `{ v: 1, session }` with 1-indexed `entries` (`turn` for debate, `response` for ask) for cold-resume transcript hydration.
4. `--timeout-ms <ms>` overrides adapter wall-clock timeouts in memory on `run`, `ask`, and `resume` without modifying `palabre.config.json` or its SHA-256 identity.
