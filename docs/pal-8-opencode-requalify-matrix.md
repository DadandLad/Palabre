# PAL-8 — OpenCode copy pilot requalification matrix

Date: 2026-12-13. **No support widening and no `smoke:real-*` run yet.**

## Current pin

- Contract: [relay-opencode-copy-contract.md](relay-opencode-copy-contract.md)
- Qualification: [relay-opencode-copy-qualification.md](relay-opencode-copy-qualification.md)
- Documented support: **Windows** + OpenCode CLI **2.0.32** only (`--copy --dir`)
- Other platforms/versions are out of support until verified

## Local observation (this machine)

- `opencode` is on PATH: `/opt/homebrew/bin/opencode`
- Reported version: **`opencode v2.5.1`** (newer than the pinned 2.0.32)
- Host OS for this note: **macOS** (darwin)

This does **not** qualify macOS or 2.5.1. It only shows the pin is stale relative to a common install.

## Proposed requalification matrix

Run only with explicit owner OK. Prefer dedicated fake projects and non-production sessions.

| Platform | OpenCode version | Scenario | Status |
| --- | --- | --- | --- |
| Windows | 2.0.32 | Baseline regression of existing qualification | pending OK |
| Windows | 2.5.x (or current) | `--copy --dir` happy path + model opt-in | pending OK |
| macOS | 2.5.x (or current) | `--copy --dir` happy path; path quoting; retention | pending OK |
| Linux | 2.5.x (or current) | same as macOS | pending OK |
| Any | Desktop OpenCode | Explicitly out of scope until CLI path is solid | blocked |

Each cell that passes must update, in the **same** change: help, `docs/guide/en`, skill references, and the copy contract/qualification docs. Failures must not silently fall back to another mode.

## Invariants to keep

- Source closed during the call; copy retained; no enforced read-only
- No auto-resend; `--copy` refuses `--open` / `--background` / `--check` / `--follow` / `--then-follow`
- Do not apply Codex/Claude guarantees to OpenCode

## Next step

Approve which cells to run first (suggest: macOS + local 2.5.1 copy path, then Windows current). Implementation/docs expansion only after green smoke for that cell.
