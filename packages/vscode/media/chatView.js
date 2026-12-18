// Palabre view (webview side). Renders the state the extension posts and sends clicks back.
// Every text from the CLI or an agent goes through textContent or escapeHtml, never raw HTML.
(function () {
  "use strict";

  const vscode = acquireVsCodeApi();
  const app = document.getElementById("app");
  const logoUri = document.body.getAttribute("data-logo");

  const IDEAS = {
    debate: [
      "Propose a cleaner folder structure for this repo.",
      "Review the architecture: strengths, risks and refactors worth doing.",
      "Find security risks in this code and how to fix them."
    ],
    chat: [
      "Explain how this project is organised.",
      "Help me plan the next feature.",
      "Walk me through a tricky bug step by step."
    ],
    ask: [
      "Which testing strategy fits this codebase best?",
      "What should we improve first in this repo?",
      "Is this dependency still a good choice?"
    ]
  };
  const PLACEHOLDER = {
    debate: "Example: review my application code and suggest the highest-priority improvements or fixes.",
    chat: "Example: explain how the sync engine decides what to upload.",
    ask: "Example: which of these two approaches should we take, and why?"
  };
  const MODE_LABEL = { debate: "Debate", chat: "Chat", ask: "Ask" };
  const DEFAULT_TURNS = 4;
  const MIN_TURNS = 1;
  const MAX_TURNS = 20;

  // Host state (last "state" message) and local composer state (survives reloads via setState).
  let host = null;
  const saved = vscode.getState() || {};
  const ui = {
    mode: saved.mode || "debate",
    agentA: saved.agentA || "",
    agentB: saved.agentB || "",
    chatAgent: saved.chatAgent || "",
    askAgents: saved.askAgents || null,
    turns: saved.turns || DEFAULT_TURNS,
    rolesOpen: Boolean(saved.rolesOpen),
    roleA: saved.roleA || "",
    roleB: saved.roleB || "",
    askRole: saved.askRole || "",
    consultAgent: "",
    draft: saved.draft || "",
    prefsApplied: false
  };

  const textarea = document.createElement("textarea");
  textarea.value = ui.draft;
  textarea.addEventListener("input", () => {
    ui.draft = textarea.value;
    persist();
  });
  textarea.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });

  function persist() {
    vscode.setState({
      mode: ui.mode, agentA: ui.agentA, agentB: ui.agentB, chatAgent: ui.chatAgent, askAgents: ui.askAgents,
      turns: ui.turns, rolesOpen: ui.rolesOpen, roleA: ui.roleA, roleB: ui.roleB, askRole: ui.askRole, draft: ui.draft
    });
  }

  function savePrefs() {
    persist();
    vscode.postMessage({
      command: "save-prefs",
      prefs: { mode: ui.mode, agentA: ui.agentA, agentB: ui.agentB, askAgents: ui.askAgents || [], chatAgent: ui.chatAgent, turns: ui.turns }
    });
  }

  // ---------- helpers ----------

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
        else if (k === "html") el.innerHTML = v; // only for our own escaped markdown output
        else el.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return el;
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function inline(s) {
    return s
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  }

  // Small markdown subset: fenced code, headings, lists, paragraphs, inline code/bold/italic.
  // Input is escaped first, so only the tags added here can appear.
  function markdown(src) {
    const lines = escapeHtml(src).split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (/^```/.test(line)) {
        const code = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
        i++;
        out.push(`<pre><code>${code.join("\n")}</code></pre>`);
        continue;
      }
      const head = /^(#{1,4})\s+(.*)$/.exec(line);
      if (head) {
        out.push(`<h${head[1].length}>${inline(head[2])}</h${head[1].length}>`);
        i++;
        continue;
      }
      if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
        const ordered = /^\s*\d+\./.test(line);
        const items = [];
        while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
          items.push(`<li>${inline(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ""))}</li>`);
          i++;
        }
        out.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
        continue;
      }
      if (!line.trim()) {
        i++;
        continue;
      }
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^```|^#{1,4}\s|^\s*([-*]|\d+\.)\s+/.test(lines[i])) para.push(lines[i++]);
      out.push(`<p>${inline(para.join("<br>"))}</p>`);
    }
    return out.join("");
  }

  const KNOWN_BADGES = { codex: "CX", claude: "CL", opencode: "OC", antigravity: "AG", vibe: "VB", user: "YOU" };
  function badgeText(name) {
    const n = String(name || "?").toLowerCase();
    if (KNOWN_BADGES[n]) return KNOWN_BADGES[n];
    const parts = n.split(/[-_\s.]+/).filter(Boolean);
    if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
    return n.slice(0, 2).toUpperCase();
  }
  function badgeColour(name) {
    let hash = 0;
    for (const ch of String(name)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return `hsl(${hash % 360}, 28%, 36%)`;
  }
  function badge(name) {
    const b = h("span", { class: "badge", text: badgeText(name), title: name });
    b.style.background = name === "user" ? "var(--vscode-button-background)" : badgeColour(name);
    return b;
  }

  const ICONS = {
    plus: '<svg viewBox="0 0 16 16" fill="currentColor"><path d="M8 2.5a.6.6 0 0 1 .6.6v4.3h4.3a.6.6 0 0 1 0 1.2H8.6v4.3a.6.6 0 0 1-1.2 0V8.6H3.1a.6.6 0 0 1 0-1.2h4.3V3.1A.6.6 0 0 1 8 2.5z"/></svg>',
    layers: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"><path d="M8 2 14 5.2 8 8.4 2 5.2z"/><path d="M2 8.1 8 11.3l6-3.2"/><path d="M2 10.9 8 14.1l6-3.2"/></svg>',
    swap: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5.5h10l-2.5-2.5"/><path d="M13 10.5H3l2.5 2.5"/></svg>',
    send: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M2.5 2.8 14 8 2.5 13.2 4.3 8z"/><path d="M4.3 8H9"/></svg>',
    stop: '<svg viewBox="0 0 16 16" fill="currentColor"><rect x="4" y="4" width="8" height="8" rx="1.2"/></svg>',
    up: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="m4.5 10 3.5-3.5 3.5 3.5"/></svg>',
    down: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="m4.5 6 3.5 3.5 3.5-3.5"/></svg>'
  };
  function icon(name) {
    const span = h("span", { html: ICONS[name] });
    span.style.display = "inline-flex";
    return span;
  }

  // ---------- derived state ----------

  function availableAgents() {
    const list = (host && host.catalog && host.catalog.agents) || [];
    return list;
  }
  function roles() {
    return (host && host.catalog && host.catalog.roles) || [];
  }
  function session() {
    return host && host.session;
  }
  function busy() {
    return Boolean(host && host.busy);
  }
  function chatLive() {
    const s = session();
    return Boolean(s && s.mode === "chat" && busy() && host.canChat);
  }
  function awaitingChatInput() {
    const s = session();
    return chatLive() && !s.activeAgent;
  }

  function applyDefaults() {
    const agents = availableAgents().filter((a) => a.available);
    const names = agents.map((a) => a.name);
    if (!ui.prefsApplied && host && host.prefs) {
      const p = host.prefs;
      if (!saved.mode && p.mode) ui.mode = p.mode;
      if (!saved.agentA && p.agentA) ui.agentA = p.agentA;
      if (!saved.agentB && p.agentB) ui.agentB = p.agentB;
      if (!saved.chatAgent && p.chatAgent) ui.chatAgent = p.chatAgent;
      if (!saved.askAgents && p.askAgents && p.askAgents.length) ui.askAgents = p.askAgents;
      if (!saved.turns && p.turns) ui.turns = p.turns;
      ui.prefsApplied = true;
    }
    if (names.length === 0) return;
    if (!names.includes(ui.agentA)) ui.agentA = names[0];
    if (!names.includes(ui.agentB) || ui.agentB === ui.agentA) ui.agentB = names.find((n) => n !== ui.agentA) || names[0];
    if (!names.includes(ui.chatAgent)) ui.chatAgent = ui.agentA;
    if (!ui.askAgents) {
      const defaults = (host.catalog.defaults && host.catalog.defaults.askAgents) || [];
      const fromDefaults = defaults.filter((n) => names.includes(n));
      ui.askAgents = fromDefaults.length ? fromDefaults : names.slice(0, 2);
    } else {
      ui.askAgents = ui.askAgents.filter((n) => names.includes(n));
    }
  }

  // ---------- actions ----------

  function submit() {
    if (chatLive()) {
      if (!awaitingChatInput()) return;
      const text = textarea.value.trim();
      if (!text) return;
      vscode.postMessage({ command: "chat-send", text });
      textarea.value = "";
      ui.draft = "";
      persist();
      return;
    }
    if (busy()) return;
    const topic = textarea.value.trim();
    if (!topic) {
      textarea.focus();
      return;
    }
    const request = { mode: ui.mode, topic };
    if (ui.mode === "debate") {
      request.agentA = ui.agentA;
      request.agentB = ui.agentB;
      request.turns = ui.turns;
      if (ui.rolesOpen) {
        request.roleA = ui.roleA;
        request.roleB = ui.roleB;
      }
    } else if (ui.mode === "ask") {
      request.askAgents = ui.askAgents || [];
      if (ui.rolesOpen) request.askRole = ui.askRole;
    } else {
      request.agentA = ui.chatAgent;
      if (ui.rolesOpen) request.roleA = ui.roleA;
    }
    vscode.postMessage({ command: "run", request });
    textarea.value = "";
    ui.draft = "";
    savePrefs();
  }

  function setMode(mode) {
    if (busy()) return;
    ui.mode = mode;
    textarea.placeholder = PLACEHOLDER[mode];
    savePrefs();
    render();
  }

  // ---------- rendering: main area ----------

  function renderHome() {
    const ideas = IDEAS[ui.mode] || IDEAS.debate;
    return h("div", { class: "home" },
      h("img", { src: logoUri, alt: "palabre" }),
      h("div", { class: "tagline", text: "Orchestrate debates between AIs." }),
      h("a", { href: "https://github.com/DadandLad/Palabre", text: "DadandLad/Palabre" }),
      h("div", { class: "ideas-title", text: `${MODE_LABEL[ui.mode]} ideas` }),
      h("div", { class: "ideas" }, ideas.map((idea) =>
        h("button", {
          class: "chip", text: idea,
          onclick: () => {
            textarea.value = idea;
            ui.draft = idea;
            persist();
            textarea.focus();
          }
        })
      ))
    );
  }

  function entryLabel(entry, s) {
    switch (entry.kind) {
      case "summary": return "Summary";
      case "ask": return `Response ${entry.index}`;
      case "debate": return `Turn ${entry.index}${s.turns ? `/${s.turns}` : ""}`;
      case "consult": return "Consulted opinion";
      case "user": return "";
      default: return "";
    }
  }

  function renderEntry(entry, s) {
    const who = entry.kind === "user" ? "user" : entry.agent;
    return h("div", { class: `msg ${entry.kind}` },
      h("div", { class: "msg-head" },
        badge(who),
        h("span", { text: entry.kind === "user" ? "You" : entry.agent }),
        h("span", { class: "meta", text: [entryLabel(entry, s), entry.kind !== "user" && entry.role ? entry.role : ""].filter(Boolean).join(" · ") })
      ),
      h("div", { class: "msg-body", html: markdown(entry.content) })
    );
  }

  function failureActions(s) {
    const f = s.failure;
    const minutes = host.resumeTimeoutMinutes;
    const btn = (label, command, primary, extra) =>
      h("button", { class: `btn ${primary ? "primary" : "secondary"}`, text: label, onclick: () => vscode.postMessage(Object.assign({ command }, extra || {})) });
    if (s.phase === "cancelled") {
      return [
        s.checkpointId && s.mode !== "chat" ? btn("Resume", "resume", false) : null,
        btn("Start new", "start-same", false)
      ];
    }
    if (f.isDrift) return [btn("Start new with same settings", "start-same", true)];
    if (f.isUntrusted) return [btn("Review & trust config", "trust-config", true), btn("Start new", "start-same", false)];
    if (f.canResume && s.mode !== "chat") {
      return [
        btn("Resume", "resume", true),
        btn(`Resume (${minutes}m timeout)`, "resume", false, { extended: true })
      ];
    }
    return [btn("Start new", "start-same", true)];
  }

  function renderSession(s) {
    const items = [];
    items.push(h("div", { class: "topic-head" }, s.topic || "Palabre", h("span", { class: "mode", text: MODE_LABEL[s.mode] || s.mode })));
    for (const n of s.notices || []) {
      if (/^Checkpoint enabled/.test(n)) continue;
      items.push(h("div", { class: "notice", text: n }));
    }
    for (const w of s.warnings || []) items.push(h("div", { class: "notice", text: `⚠ ${w}` }));
    for (const entry of s.entries || []) items.push(renderEntry(entry, s));

    if (s.phase === "hydrating") items.push(h("div", { class: "working" }, h("span", { class: "dots", text: "Loading session" })));
    if (s.activeAgent) {
      items.push(h("div", { class: "working" },
        badge(s.activeAgent.agent),
        h("span", { class: "dots", text: `${s.activeAgent.label} · ${s.activeAgent.agent} is working` })
      ));
    } else if ((s.phase === "running" || s.phase === "resuming") && s.mode !== "chat") {
      items.push(h("div", { class: "working" }, h("span", { class: "dots", text: s.phase === "resuming" ? "Resuming" : "Preparing session" })));
    }

    if (s.failure && (s.phase === "failed" || s.phase === "cancelled")) {
      const cancelled = s.phase === "cancelled";
      items.push(h("div", { class: `banner ${cancelled ? "warn" : "error"}` },
        h("div", { class: "title", text: cancelled ? "Session cancelled" : s.failure.isTimeout ? "Session stopped: the agent timed out" : `Session stopped (${s.failure.code})` }),
        h("div", { text: s.failure.message }),
        h("div", { class: "actions" }, failureActions(s))
      ));
    }
    if (s.phase === "completed") {
      items.push(h("div", { class: "banner ok" },
        h("div", { class: "title", text: "Session complete" }),
        h("div", { class: "actions" },
          s.outputPath ? h("button", { class: "btn primary", text: "Open export .md", onclick: () => vscode.postMessage({ command: "open-export" }) }) : null,
          h("button", { class: "btn secondary", text: "New session", onclick: () => vscode.postMessage({ command: "new-session" }) })
        )
      ));
    }
    return h("div", null, items);
  }

  function relTime(iso) {
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return iso;
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m}m ago`;
    const hr = Math.round(m / 60);
    return hr < 24 ? `${hr}h ago` : `${Math.round(hr / 24)}d ago`;
  }

  function renderHistory() {
    const hs = host.history || { sessions: [] };
    const list = [];
    if (hs.loading) list.push(h("p", { class: "hint", text: "Loading sessions…" }));
    if (hs.error) list.push(h("div", { class: "banner error", text: hs.error }));
    if (!hs.loading && !hs.error && hs.sessions.length === 0) {
      list.push(h("p", { class: "hint", text: "No saved sessions yet. Every Debate and Ask is saved so it can be resumed." }));
    }
    for (const s of hs.sessions) {
      if (!s.valid) {
        list.push(h("div", { class: "session" },
          h("div", { class: "t", text: s.id }),
          h("div", { class: "m", text: `Unreadable · ${s.warning}` }),
          h("div", { class: "row" }, h("button", { class: "link", text: "Delete", onclick: () => vscode.postMessage({ command: "session-delete", id: s.id, label: s.id }) }))
        ));
        continue;
      }
      const resumable = s.resumable && !busy();
      list.push(h("div", { class: "session" },
        h("div", { class: "t", text: s.topic, title: s.topic }),
        h("div", { class: "m" },
          h("span", { class: `st-${s.status}`, text: s.status }),
          ` · ${MODE_LABEL[s.mode] || s.mode} · ${s.responses} responses · ${s.nextPhase ? `next: ${s.nextPhase}` : "done"} · ${relTime(s.updatedAt)}`
        ),
        h("div", { class: "row" },
          resumable ? h("button", { class: "link", text: "Resume", onclick: () => vscode.postMessage({ command: "session-resume", id: s.id }) }) : null,
          resumable ? h("button", { class: "link", text: `Resume (${host.resumeTimeoutMinutes}m timeout)`, onclick: () => vscode.postMessage({ command: "session-resume", id: s.id, extended: true }) }) : null,
          h("button", { class: "link", text: "Open", disabled: busy(), onclick: () => vscode.postMessage({ command: "session-open", id: s.id }) }),
          h("button", { class: "link", text: "Delete", onclick: () => vscode.postMessage({ command: "session-delete", id: s.id, label: s.topic }) })
        )
      ));
    }
    return h("div", null,
      h("div", { class: "history-head" },
        h("h2", { text: "History" }),
        h("button", { class: "link", text: "Back", onclick: () => vscode.postMessage({ command: "back" }) })
      ),
      list
    );
  }

  // ---------- rendering: composer ----------

  function agentSelect(value, onChange, exclude) {
    const sel = h("select", { onchange: (e) => onChange(e.target.value), disabled: busy() });
    for (const a of availableAgents()) {
      const opt = h("option", { value: a.name, text: a.available ? a.name : `${a.name} (unavailable)`, disabled: !a.available || a.name === exclude });
      if (a.name === value) opt.selected = true;
      sel.appendChild(opt);
    }
    return sel;
  }

  function roleSelect(value, onChange, label) {
    const sel = h("select", { onchange: (e) => onChange(e.target.value), disabled: busy() });
    sel.appendChild(h("option", { value: "", text: "configured role" }));
    for (const r of roles()) {
      const opt = h("option", { value: r, text: r });
      if (r === value) opt.selected = true;
      sel.appendChild(opt);
    }
    return h("label", null, label, sel);
  }

  function renderAgentsRow() {
    if (chatLive()) {
      const s = session();
      const current = (s.agents && s.agents[0] && s.agents[0].name) || ui.chatAgent;
      const others = availableAgents().filter((a) => a.available && a.name !== current);
      if (!ui.consultAgent || !others.some((a) => a.name === ui.consultAgent)) ui.consultAgent = others[0] ? others[0].name : "";
      const sel = h("select", { onchange: (e) => { ui.consultAgent = e.target.value; } });
      for (const a of others) {
        const opt = h("option", { value: a.name, text: a.name });
        if (a.name === ui.consultAgent) opt.selected = true;
        sel.appendChild(opt);
      }
      return h("div", { class: "agents" },
        h("div", { class: "pick" }, badge(current), h("span", { text: current })),
        others.length ? h("div", { class: "pick" },
          sel,
          h("button", {
            class: "btn secondary", text: "Consult", disabled: !awaitingChatInput(),
            title: "Ask another agent for a second opinion on the conversation so far",
            onclick: () => vscode.postMessage({ command: "chat-consult", agent: ui.consultAgent })
          })
        ) : null
      );
    }
    if (ui.mode === "debate") {
      return h("div", { class: "agents" },
        h("div", { class: "pick" }, badge(ui.agentA), agentSelect(ui.agentA, (v) => { ui.agentA = v; if (ui.agentB === v) ui.agentB = availableAgents().find((a) => a.available && a.name !== v)?.name || ""; savePrefs(); render(); }, null)),
        h("button", {
          class: "icon-btn plain", title: "Swap agents", disabled: busy(),
          onclick: () => { const t = ui.agentA; ui.agentA = ui.agentB; ui.agentB = t; savePrefs(); render(); }
        }, icon("swap")),
        h("div", { class: "pick" }, badge(ui.agentB), agentSelect(ui.agentB, (v) => { ui.agentB = v; savePrefs(); render(); }, ui.agentA))
      );
    }
    if (ui.mode === "chat") {
      return h("div", { class: "agents" },
        h("div", { class: "pick" }, badge(ui.chatAgent), agentSelect(ui.chatAgent, (v) => { ui.chatAgent = v; savePrefs(); render(); }, null))
      );
    }
    const chosen = new Set(ui.askAgents || []);
    return h("div", { class: "agents" },
      h("div", { class: "ask-agents" }, availableAgents().map((a) => {
        const on = chosen.has(a.name);
        return h("label", {
          class: `${on ? "on" : ""} ${a.available ? "" : "off"}`, title: a.available ? (on ? "Asked" : "Not asked") : "Unavailable",
          onclick: (e) => {
            e.preventDefault();
            if (!a.available || busy()) return;
            const next = new Set(ui.askAgents || []);
            if (next.has(a.name)) next.delete(a.name); else next.add(a.name);
            ui.askAgents = availableAgents().map((x) => x.name).filter((n) => next.has(n));
            savePrefs();
            render();
          }
        }, badge(a.name), a.name);
      }))
    );
  }

  function renderRoles() {
    if (!ui.rolesOpen || chatLive()) return null;
    const row = h("div", { class: "roles" });
    if (ui.mode === "debate") {
      row.appendChild(roleSelect(ui.roleA, (v) => { ui.roleA = v; persist(); }, `${ui.agentA}: `));
      row.appendChild(roleSelect(ui.roleB, (v) => { ui.roleB = v; persist(); }, `${ui.agentB}: `));
    } else if (ui.mode === "ask") {
      row.appendChild(roleSelect(ui.askRole, (v) => { ui.askRole = v; persist(); }, "Shared role: "));
    } else {
      row.appendChild(roleSelect(ui.roleA, (v) => { ui.roleA = v; persist(); }, "Conversation role: "));
    }
    return row;
  }

  function renderComposer() {
    const live = chatLive();
    const running = busy();
    textarea.placeholder = live ? "Your turn. Reply to the agent…" : PLACEHOLDER[ui.mode];
    textarea.disabled = running && !live ? true : live && !awaitingChatInput();

    const ctx = (host.context || []).length
      ? h("div", { class: "ctx", title: "Editing an attached file blocks Resume for this session" }, host.context.map((p) =>
          h("span", null, p, h("button", { title: "Remove from context", text: "×", disabled: running, onclick: () => vscode.postMessage({ command: "remove-context", path: p }) }))
        ))
      : null;

    const turns = ui.mode === "debate" && !live
      ? h("div", { class: "turns", title: "Number of debate turns" },
          h("span", { class: "lbl", text: "Turns" }),
          h("button", { title: "Decrease turn count", disabled: running || ui.turns <= MIN_TURNS, onclick: () => { ui.turns = Math.max(MIN_TURNS, ui.turns - 1); savePrefs(); render(); } }, icon("down")),
          h("span", { class: "val", text: String(ui.turns) }),
          h("button", { title: "Increase turn count", disabled: running || ui.turns >= MAX_TURNS, onclick: () => { ui.turns = Math.min(MAX_TURNS, ui.turns + 1); savePrefs(); render(); } }, icon("up"))
        )
      : null;

    let sendBtn;
    if (running && !live) {
      sendBtn = h("button", { class: "icon-btn send", title: "Stop the session (it stays in History and can be resumed)", onclick: () => vscode.postMessage({ command: "cancel" }) }, icon("stop"));
    } else {
      sendBtn = h("button", {
        class: "icon-btn send", title: live ? "Send" : "Run", disabled: live && !awaitingChatInput(),
        onclick: submit
      }, icon("send"));
    }

    return h("div", { class: "composer-wrap" },
      h("div", { class: "composer" },
        h("div", { class: "modes" },
          h("div", { class: "seg" }, ["debate", "chat", "ask"].map((m) =>
            h("button", { class: (live ? m === "chat" : ui.mode === m) ? "on" : "", text: MODE_LABEL[m], disabled: running, onclick: () => setMode(m) })
          ))
        ),
        h("div", { class: "subject-head" },
          h("label", { text: live ? "Message" : "Subject" }),
          h("span", { class: "keys", text: live ? "Enter to send · Shift+Enter: new line" : "Enter to run · Shift+Enter: new line" })
        ),
        textarea,
        ctx,
        renderAgentsRow(),
        renderRoles(),
        h("div", { class: "bottom" },
          h("button", { class: "icon-btn", title: "Add context", disabled: running, onclick: () => vscode.postMessage({ command: "add-context" }) }, icon("plus")),
          h("button", {
            class: `icon-btn ${ui.rolesOpen ? "on" : ""}`, title: "Roles (advanced)", disabled: running,
            onclick: () => { ui.rolesOpen = !ui.rolesOpen; persist(); render(); }
          }, icon("layers")),
          live ? h("button", { class: "btn secondary", text: "End chat", title: "End the chat and write the Markdown export", disabled: !awaitingChatInput(), onclick: () => vscode.postMessage({ command: "chat-end" }) }) : null,
          live ? h("button", { class: "btn secondary", text: "Stop", onclick: () => vscode.postMessage({ command: "cancel" }) }) : null,
          h("span", { class: "spacer" }),
          turns,
          sendBtn
        )
      ),
      renderStatus()
    );
  }

  function statusText() {
    if (host.cliError) return h("span", { class: "err", text: host.cliError });
    const s = session();
    if (!s) return "Ready to start a session";
    if (chatLive()) return s.activeAgent ? `${s.activeAgent.agent} is ${s.activeAgent.label.toLowerCase()}…` : "Your turn";
    switch (s.phase) {
      case "running": return "Session running";
      case "resuming": return "Resuming session";
      case "hydrating": return "Loading session";
      case "completed": return "Session complete";
      case "cancelled": return "Session cancelled";
      case "failed": return "Session stopped";
      default: return "Ready to start a session";
    }
  }

  function renderStatus() {
    return h("div", { class: "status" }, h("span", null, statusText()), h("span", { text: host.version ? `CLI v${host.version}` : "" }));
  }

  // ---------- top-level render ----------

  let lastEntryCount = 0;
  function render() {
    if (!host) return;
    const main = app.querySelector(".main");
    const atBottom = !main || main.scrollHeight - main.scrollTop - main.clientHeight < 40;
    const hadFocus = document.activeElement === textarea;
    const sel = [textarea.selectionStart, textarea.selectionEnd];

    const s = session();
    let content;
    if (host.screen === "history") content = renderHistory();
    else if (s) content = renderSession(s);
    else content = renderHome();

    const newMain = h("div", { class: "main" }, content);
    app.replaceChildren(newMain, renderComposer());

    const entries = s ? (s.entries || []).length : 0;
    if (host.screen !== "history" && (atBottom || entries !== lastEntryCount)) newMain.scrollTop = newMain.scrollHeight;
    lastEntryCount = entries;
    if (hadFocus && !textarea.disabled) {
      textarea.focus();
      textarea.setSelectionRange(sel[0], sel[1]);
    }
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || msg.type !== "state") return;
    host = msg;
    if (host.catalog) applyDefaults();
    if (msg.pendingMode) ui.mode = msg.pendingMode;
    if (msg.prefillTopic) {
      textarea.value = msg.prefillTopic;
      ui.draft = msg.prefillTopic;
      if (msg.prefillMode) ui.mode = msg.prefillMode;
    }
    persist();
    render();
    if (awaitingChatInput()) textarea.focus();
  });

  textarea.placeholder = PLACEHOLDER[ui.mode];
  vscode.postMessage({ command: "ready" });
})();
