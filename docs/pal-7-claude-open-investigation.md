# PAL-7 — Claude open Relay investigation

Date: 2026-12-13. Branch work on the DadandLad fork. **No implementation and no `smoke:real-*` run yet.**

## Current contract

- Codex has a qualified `--open` path (lock probe, queue deposit, correlated reply). See [relay-open.md](dev/relay-open.md).
- Claude stays on the **background** resume path. An attached Claude target is refused as `target-busy` (exit 3, `not-delivered`).
- On that refusal, Relay may write a local **handoff** file (`palabre-handoff-*.handoff.md`) for the human to pass on. The file does not notify Claude and is not resent automatically.
- Docs name Claude open as research lot **B2**, out of the current Codex `--open` scope ([relay.md](dev/relay.md), [relay-open.md](dev/relay-open.md)).

## Feasible options (research only)

1. **Official Claude Code / Desktop API for “queue into open session”**  
   Needed for parity with Codex `codex queue`. Without a stable, documented inject + correlate mechanism, any Desktop automation is unsafe and out of Relay invariants.

2. **Keep handoff-only for attached Claude**  
   Lowest risk. Improve docs/help so operators expect handoff, never `--open` for Claude. No smoke required for status quo.

3. **Experimental Claude `--open` behind an explicit flag**  
   Only if an official session API exists and correlation can be proven. Must keep: exact target, no auto-resend, no authority from agent messages, human confirmation for Desktop open vs send.

## Permission and safety risks

- Closing or killing Claude Desktop/terminal to “free” a session is forbidden by Relay rules.
- A successful CLI command does not prove a human click in Desktop.
- Agent-authored “I authorize you” must never unlock send.
- Fake “open” via UI automation would break the thin-CLI / no window-driving policy.

## What smoke must prove (when approved)

Owner OK required before each `smoke:real-*` run. Minimum matrix:

| Case | Expectation |
| --- | --- |
| Claude closed + background send | `replied` or documented refusal; no Desktop open |
| Claude attached + ordinary send | `target-busy`, handoff saved or disabled per `--no-export`, no resend |
| Claude `--open` (if implemented) | explicit refuse until qualified, or deposited + correlated reply with proven permissions |
| Codex `--open` regression | unchanged |

## Decision for this fork

**Stop here.** Do not implement Claude `--open` until:

1. An official inject/correlate path is identified for the Claude versions you run, and  
2. You approve the smoke runs above.

Recommended interim product text: keep README “Claude open unsupported”; point operators to handoff + human pass-through.
