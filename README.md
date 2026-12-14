# PALABRE

<p>
  <a href="https://github.com/DadandLad/Palabre"><img src="https://img.shields.io/badge/repo-DadandLad%2FPalabre-18181B?style=flat&colorB=7C3AED" alt="Repository"></a>
  <a href="https://github.com/DadandLad/Palabre/blob/main/LICENSE"><img src="https://img.shields.io/github/license/DadandLad/Palabre.svg?style=flat&colorA=18181B&colorB=7C3AED" alt="License"></a>
  <a href="https://github.com/DadandLad/Palabre#readme"><img src="https://img.shields.io/badge/docs-README-18181B?logo=github&logoColor=7C3AED" alt="Documentation"></a>
</p>

![PALABRE](docs/assets/palabre-logo-text-og.png)

## English

### Fork (DadandLad)

This repository is the **DadandLad** fork of [JuReyms/Palabre](https://github.com/JuReyms/Palabre).

- **Ownership:** [DadandLad/Palabre](https://github.com/DadandLad/Palabre)
- **npm package:** `@dadandlad/palabre` (CLI binary remains `palabre`). Not published yet; `palabre update` will not install from npm until a first publish exists, and it never installs the upstream `palabre` package.
- **Upstream:** occasional merges from JuReyms/Palabre are welcome. English-only and branding changes will conflict with those merges; that cost is accepted.
- **Tracker:** BureauCat project `PAL` in the `dadandlad` workspace.
- **Language:** English only. The French message catalogue and `docs/guide/fr` were removed (PAL-5); upstream merges will conflict on those paths.

**Let your AI tools work together. Compare views. Move your work and decisions forward.**

Palabre offers several ways to work with your usual AI tools: cooperate, examine a proposal or inform a decision. Choose the mode that fits your need; you stay in control.

Bring different viewpoints into the work, use the tools and subscriptions that fit your budget, and keep your freedom to choose providers. Agreement between agents still needs evidence and checks.

Palabre calls the AI assistants you bring into the work **agents**, for example through Codex, Claude Code, OpenCode or a local model with Ollama. **Models** are the AI engines those tools use.

### Your data, your tools

**The Palabre CLI does not collect your data: no Palabre account, no CLI telemetry, no Palabre server receiving your conversations.** It runs on your machine.

- **Local AI exchanges:** Debate, Ask and Chat can use a local Ollama server and local models, including for summaries. Launch them from your terminal, without a remote AI assistant, to keep these exchanges on your machine.
- **Your choice of providers:** if you include a remote tool or model, it receives the prompts and context it needs, under its own privacy policy. Palabre adds no intermediary collecting your conversations.
- **Local records:** Palabre saves its Markdown exports on your machine. You choose whether to share them.

**Ollama does not always mean local:** a cloud model or a remote server sends the necessary data off your machine, even if you access the cloud model through a local Ollama server. All participants, including summaries, must use local models for local AI exchanges.

[Privacy and what stays local](https://palab.re/en/get-started/introduction#privacy)

### Where can you use Palabre?

- **In your usual AI assistant**, in its CLI or desktop app: ask it to use Palabre in plain language. With the Palabre skill and permission to run local commands, it can launch Relay, Debate, Ask or Chat and report back to you.
- **In a terminal**: run `palabre` for interactive menus (TUI) to use Debate, Ask and Chat, or use the direct commands, including Relay.

The conversational route works with compatible assistants such as Codex and Claude Code, not with every chat app. If your app supports voice input, you can dictate the same request: voice comes from your app, not Palabre.

### One product, four modes

| Mode | When it helps | Shape |
| --- | --- | --- |
| **Relay** | Delegate a task to another agent and bring its reply back. | `you → A → B → A → you` |
| **Debate** | Work through two positions and their disagreements. | `A ↔ B → summary` |
| **Ask** | Compare 1–4 independent opinions, without mutual influence. | `question → separate answers → comparison` |
| **Chat** | Advance with one interlocutor and occasionally request another opinion. | `you ↔ A`, with a one-off consultation of B |

Debate, Ask and Chat start new exchanges; unlike Relay, they do not pick up your existing Codex or Claude Code conversations.

### Relay mode: cooperate from your usual conversation

Talk to your usual tool, the lead. It sends a task or review request to a teammate and brings the result back — without you copying messages between windows. This lead/teammate workflow belongs to **Relay**.

```text
You → Your tool (lead) → Palabre Relay → Teammate
          ↑                               │
          └────────── reply ───────────────┘
```

For example, from Codex:

> Use Palabre to ask Claude Code to review these changes without modifying files. Explain its findings and any disagreements.

Relay can create a new conversation or continue one you choose. Each send is explicit; it does not start an autonomous conversation loop. The [Palabre skill](https://palab.re/en/get-started/skill) gives your assistant instructions for using Palabre and reporting back to you.

The lead can delegate coding, analysis or review through a path with the required permissions. An optional GitHub link and participant name keep the work identifiable in local records. Issues, PRs and comments can hold useful outcomes within authorized work; attaching the link publishes nothing. Work without GitHub keeps the same direct exchanges. [Tracking and attribution](https://palab.re/en/usage/relay#work-method-and-optional-github-tracking).

Each tool keeps its own conversation and quotas. The request must carry the useful context; Relay does not automatically share their memories. Cross-checking can help catch errors, but agreement between tools is not proof of correctness.

**Relay currently connects Codex and Claude Code conversations.** Relay can also send a message to a Codex conversation you are already using in its app or terminal. Sending to Claude Code while its conversation is in use in a terminal or desktop app is not yet supported. See the [Relay guide](https://palab.re/en/usage/relay) for setup, platform requirements and the OpenCode pilot.

#### A real example: writing this README

Codex drafted this README and asked Claude Code for a critical review through Palabre Relay. Their exchanges revealed ambiguities; the maintainer chose the changes to apply. Finally, a test of the Relay copy pilot checked what OpenCode understood from the document.

You can use the same approach:

> Write the README with me. Use Palabre Relay to ask Claude Code for a critical review, discuss its findings, then present the proposed changes to me before applying them.

### Which tools work with which modes?

These are the tools Palabre can call, once installed and configured — regardless of which compatible assistant you use to launch Palabre.

| AI tool | Relay | Debate | Ask | Chat |
| --- | --- | --- | --- | --- |
| Codex | Yes | Yes | Yes | Yes |
| Claude Code | Yes, in the background | Yes | Yes | Yes |
| OpenCode | Experimental, on a copy (1) | Yes | Yes | Yes |
| Antigravity CLI | No | Yes | Yes | Yes |
| Mistral Vibe | No | Yes | Yes | Yes |
| Ollama (local models) | No | Yes | Yes | Yes |

> **Note (1) — OpenCode Relay:** this experimental pilot works on a copy of an existing conversation. Windows, CLI 2.0.32 only; Desktop use has not been verified. It uses your usual OpenCode environment, with no enforced read-only mode; `--model provider/model[#variant]` changes the model of the copy only. [Relay requirements and limits](https://palab.re/en/usage/relay).

Codex and Claude Code can also coordinate Relay exchanges.

**Roles complement Debate, Ask and Chat.** For example, an `implementer` proposes a solution while a `reviewer` looks for risks. Roles change the instruction, not the model or permissions. They do not configure Relay; “lead” and “teammate” describe coordination instead. [Roles and configuration](https://palab.re/en/get-started/configuration).

### Install and try

The commands below require Node.js 20+ and pnpm — [other package managers](https://palab.re/en/get-started/installation). You also need an installed, authenticated AI tool (or a configured local Ollama model). A Debate needs two configured agents. Your tools' own subscriptions, costs and quotas still apply.

```powershell
pnpm add --global palabre
palabre
```

The first interactive launch creates the global configuration if needed and detects installed tools. Use `palabre doctor` for diagnostics.

#### From your assistant — desktop app or CLI

Install the skill for the assistant you use, then reload it in that assistant:

```powershell
palabre skill --install codex
# For Claude Code instead: palabre skill --install claude
```

Continue in your usual conversation. No Palabre command to memorize:

> Use Palabre Relay to ask Claude Code to review this plan without changing files.

Or, to have two agents challenge the plan together:

> Use Palabre Debate to have Codex and Claude Code discuss this plan, challenge each other's proposals and summarize their agreements and disagreements.

Ask and Chat are also available for independent opinions or a conversation with one agent. Type your request, or dictate it if your app supports voice input. Your assistant runs Palabre locally and brings the result back into your conversation.

[Set up the skill](https://palab.re/en/get-started/skill) · [Your first Relay](https://palab.re/en/get-started/first-relay)

#### Directly from a terminal

Run `palabre` to choose a mode from the menus. For direct commands instead:

```powershell
palabre relay --new --background --to claude --subject "Review the plan" "Read docs/plan.md without changing files."
palabre codex-claude --mode debate "Challenge this plan" -t 4 --files docs/plan.md
```

### What stays under your control

Relay messages grant no extra permissions. **Background is the default** for Codex/Claude, with limited tools and a closed conversation required. If the Codex conversation is open, your agent explains the choice: keep background, or send into that conversation with its current tools and permissions, **including writing if allowed**. You can choose this for one exchange, or confirm **Prefer the open conversation** as your usual setting (technical value `auto`); a closed conversation then runs in background. Existing explicit settings are preserved. If delivery is uncertain, Palabre does not send again automatically.

### Keep a record of your exchanges

For selected Relay outcomes, the lead can prepare an attributed report for an existing GitHub issue or PR. `palabre relay publish` shows the exact comment, publishing account and visibility, then requires your keyboard confirmation in a visible terminal. It returns the confirmed comment link; intermediate exchanges stay in Relay. [Report publication](https://palab.re/en/usage/relay).

Palabre saves exchanges as Markdown files in `.palabre/` by default: `.relay.md`, `.debate.md`, `.ask.md` and `.chat.md`. Debate and Ask also include a summary when enabled. Read them again, keep them with your project or share them after checking for sensitive information. [Export details](https://palab.re/en/usage/exports).

### Documentation and integrations

Full documentation: **[palab.re](https://palab.re/en)** — [Relay](https://palab.re/en/usage/relay), [Debate](https://palab.re/en/get-started/first-debate), [CLI reference](https://palab.re/en/reference/cli), [Troubleshooting](https://palab.re/en/troubleshooting).

For agents: operating instructions in [`skills/palabre/SKILL.md`](./skills/palabre/SKILL.md).

[Cursor / VS Code extension](packages/vscode/) (`dadandlad.palabre`): Debate and Ask with checkpoints and Resume on error; [build and sideload](packages/vscode/docs/sideloading.md). [Integration contracts](https://palab.re/en/integrations/ndjson): JSON/NDJSON for other clients.

[Contributing and local development](./AGENTS.md) · [Changelog](./CHANGELOG.md) · [Roadmap](https://palab.re/en/roadmap) · [MIT license](./LICENSE)
