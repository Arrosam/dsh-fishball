/* Watch redesign mockup (design artifact only; no product code). */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const icon = (name, cls = "") => `<svg class="${cls}" aria-hidden="true"><use href="#${name}"/></svg>`;
const params = new URLSearchParams(location.search);
const state = {
  scenario: params.get("scenario") || params.get("state") || "active",
  panel: params.get("panel") === "0" ? null : (params.get("panel") || "watch"),
  paused: false,
  dropped: false,
  theme: params.get("theme") || "light",
  quote: null,
};
const SCENARIOS = {
  active: "Active Watch · hourly window. Recent checks succeeded silently; the owner chat has no Watch message.",
  reply: "Reply found · one chat report. The reply arrived at 13:00; the Watch stopped itself (reply-received stop condition).",
  paused: "Paused by owner · no checks run while paused. Resume starts the next future occurrence.",
  legacy: "Legacy Watch · keeps its old hook and task-session behavior until converted in chat.",
};
const BASE_RUNS = [
  { time: "13:00", outcome: "none", note: "Searched Gmail, Slack and Calendar · no qualifying reply" },
  { time: "12:00", outcome: "none", note: "Searched Gmail, Slack and Calendar · no qualifying reply" },
  { time: "11:00", outcome: "none", note: "Searched Gmail, Slack and Calendar · no qualifying reply" },
  { time: "10:00", outcome: "error", note: "Slack tool was unavailable · next check retried" },
  { time: "09:00", outcome: "none", note: "Searched Gmail, Slack and Calendar · no qualifying reply" },
];
const FOUND_RUN = { time: "13:00", outcome: "found", note: "Mia Chen · Gmail · “The Harbour Room is available on 14 March…”" };
const REPLY = {
  source: "Gmail · personal", conversation: "Re: Offsite venue options",
  sender: "Mia Chen <mia@example.com>", excerpt: "The Harbour Room is available on 14 March; I have placed a hold for you until Friday.",
  evidence: "message-id: <20261220…@example.com> · searchable in Gmail",
};
function currentLifecycle() {
  if (state.dropped) return { state: "stopped", label: "Dropped", reason: "dropped" };
  if (state.scenario === "reply") return { state: "stopped", label: "Stopped", reason: "reply_received" };
  if (state.scenario === "paused" || state.paused) return { state: "paused", label: "Paused", reason: "owner" };
  return { state: "active", label: "Active", reason: "created" };
}
function watchCard(life) {
  const stopped = life.state === "stopped";
  const line = stopped ? (state.dropped ? "Dropped by owner · no future checks" : "Stopped by stop condition · reply received")
    : life.state === "paused" ? "Every hour · 09:00–21:00 Pacific/Auckland · paused"
    : "Every hour · 09:00–21:00 Pacific/Auckland · next 14:00";
  const last = stopped ? (state.scenario === "reply" ? "Last check 13:00 · <strong>reply found</strong>" : "No further checks scheduled")
    : life.state === "paused" ? "Last check 12:00 · no reply"
    : "Last check 13:00 · no reply";
  return `<article class="watch-card" data-tone="${stopped ? "stopped" : life.state}" data-selected="${state.panel === "watch"}" data-card="watch" tabindex="0" role="button" aria-expanded="${state.panel === "watch"}" aria-label="Open Watch details for Mia — venue reply">
    <div class="watch-top"><div class="grow">
      <div class="watch-title"><strong>Mia — venue reply</strong><span class="watch-badge">${icon("eye")}Watch</span><span class="state-chip" data-state="${life.state}">${esc(life.label)}</span></div>
      <p class="watch-line">${icon("clock")}${line}</p>
      <p class="watch-sub">${last}</p>
    </div><button type="button" class="btn" data-action="toggle-panel" aria-expanded="${state.panel === "watch"}">${state.panel === "watch" ? "Hide details" : "Details"}</button></div>
  </article>`;
}
function legacyCard(selected) {
  return `<article class="watch-card" data-tone="legacy" data-selected="${selected}" data-card="legacy" tabindex="0" role="button" aria-expanded="${selected}" aria-label="Open legacy Watch details for Dispatch mail">
    <div class="watch-top"><div class="grow">
      <div class="watch-title"><strong>Dispatch mail</strong><span class="watch-badge legacy">${icon("eye")}Watch</span><span class="state-chip" data-state="legacy">Legacy</span></div>
      <p class="watch-line">${icon("clock")}Old hook · timer · armed by its task session</p>
      <p class="watch-sub">Legacy watches keep their old trigger until converted</p>
    </div><button type="button" class="btn" data-action="toggle-panel" aria-expanded="${selected}">${selected ? "Hide details" : "Details"}</button></div>
  </article>`;
}
function runList(life) {
  const runs = life.state === "stopped" && state.scenario === "reply" ? [FOUND_RUN, ...BASE_RUNS.slice(1)] : BASE_RUNS;
  return `<ul class="runs" aria-label="Recent checks">${runs.map((r) => `<li class="run" data-outcome="${r.outcome}"><time>${r.time}</time><span class="outcome">${r.outcome === "none" ? "No reply" : r.outcome === "found" ? "Reply found" : "Failed"}</span><span class="run-note">${esc(r.note)}</span></li>`).join("")}</ul>`;
}
function detailPanel(life) {
  if (state.panel === "legacy") return legacyPanel();
  const stopped = life.state === "stopped";
  const paused = life.state === "paused";
  const statusText = stopped ? (state.dropped ? "Dropped — schedule stopped" : "Stopped — reply received")
    : paused ? "Paused by you — no checks run" : "Active — fresh session at each scheduled time";
  const controls = state.dropped ? "" : stopped ? `<button type="button" class="btn" disabled title="Stop condition already met">Watch stopped</button>`
    : `<button type="button" class="btn primary" data-action="pause-resume">${paused ? "▶ Resume" : "Ⅱ Pause"}</button>`;
  const stopTags = `<span class="stop-tag${stopped ? "" : " unmet"}">A reply is found</span><span class="stop-tag unmet">Related task closes</span><span class="stop-tag unmet">After 31 Dec 2026 (local date)</span>`;
  return `<section class="detail-panel" aria-label="Watch details">
    <div class="panel-top"><div><h3>Mia — venue reply</h3><p>${esc(statusText)}</p></div>
      <div class="actions">${controls}<button type="button" class="btn" data-action="quote-edit">${icon("quote")}Ask Fishball to edit</button><button type="button" class="btn danger" data-action="drop">Drop</button></div></div>
    <div class="detail-grid">
      <div class="field"><span class="label">Schedule</span><div class="value">Every hour · 09:00–21:00<br>Pacific/Auckland${stopped ? "" : paused ? "<br>Next check: after Resume" : "<br>Next check: 14:00"}</div></div>
      <div class="field"><div class="stop-row" style="justify-content:space-between;align-items:center"><span class="label">Stop when</span><span class="label" style="font-weight:400">any one is met</span></div><div class="stop-row">${stopTags}</div></div>
      <div class="field span2"><span class="label">Wait for</span><div class="value">A reply from Mia Chen about the venue contract for the 2027 offsite.</div></div>
      <div class="field"><span class="label">Where to look</span><div class="value">Search mail and Slack by Mia Chen and by venue / offsite topics; check shared calendar events too.</div><div class="chips" style="margin-top:5px"><span class="chip ok">${icon("mail")}Gmail · personal</span><span class="chip ok">${icon("chat")}Slack · workspace</span><span class="chip ok">${icon("cal")}Calendar · primary</span></div></div>
      <div class="field"><span class="label">What counts as a reply</span><div class="value">A message from Mia, or someone replying on her behalf, that answers the venue question or confirms a venue. Newsletters and automatic notifications do not count.</div></div>
      <div class="field span2"><span class="label">Your task note</span><div class="value">Check the thread I forwarded last week too. Search by person and topic, not just that thread.</div></div>
    </div>
    <div><div class="section-head" style="margin-bottom:6px"><h2>Recent checks</h2><span class="pill">${icon("clock")}Each run is a new session</span></div>${runList(life)}</div>
    <div class="panel-foot"><span>Read-only display · fields are edited in chat with Fishball</span><span>Checks with no reply post nothing in chat</span></div>
  </section>`;
}
function legacyPanel() {
  return `<section class="detail-panel" aria-label="Legacy Watch details">
    <div class="panel-top"><div><h3>Dispatch mail</h3><p>Legacy watch — keeps its old trigger until converted</p></div>
      <div class="actions"><button type="button" class="btn" data-action="convert">${icon("quote")}Convert in chat</button><button type="button" class="btn danger" data-action="drop">Drop</button></div></div>
    <div class="detail-grid">
      <div class="field"><span class="label">Old trigger</span><div class="value">Timer hook “Check dispatch mail” · armed by its task session</div></div>
      <div class="field"><span class="label">Why conversion is manual</span><div class="value">The old hook has no check frequency, full instruction, reply criteria or stop condition. Fishball will ask for the missing fields.</div></div>
      <div class="field span2"><span class="label">What stays on conversion</span><div class="value">This task, its Project, note, title and dependencies stay. The old hook stops and a scheduled Watch starts after you confirm the complete instruction in chat.</div></div>
    </div>
  </section>`;
}
function chatPane(life) {
  const found = state.scenario === "reply" && !state.dropped;
  const replyBubble = found ? `<div class="msg fish"><span class="meta">Fishball · just now</span>
    <p><strong>Mia replied about the venue</strong></p>
    <div class="report"><div class="quote-evidence"><strong>${REPLY.sender}</strong><br>${esc(REPLY.conversation)} · ${REPLY.source}<br><span>“${esc(REPLY.excerpt)}”</span></div>
    <ul><li>Reply from Mia matching your criteria.</li><li>Evidence: ${esc(REPLY.evidence)}</li></ul>
    <div class="stopped">✓ Watch stopped — reply received.</div></div></div>` : "";
  const statusNote = state.dropped ? "This Watch was dropped. No further checks will run."
    : life.state === "paused" ? "Paused by you. No checks run and no messages are posted while paused."
    : found ? "Report delivered once. Earlier empty checks posted nothing in this conversation."
    : "The 13:00 check found no reply and posted nothing here. Only a found reply appears in this chat.";
  const composer = state.quote ? `<div class="composer has-quote"><span>${esc(state.quote)}</span><span class="send">↑</span></div>` : `<div class="composer"><span>Message Fishball…</span><span class="send">↑</span></div>`;
  return `<div class="chat-head"><span class="fish-mark">${icon("fish")}</span><div><strong>Fishball</strong><p>Offsite planning · Project conversation</p></div></div>
    <div class="chat-body">
      <div class="msg owner"><span class="meta">You · 08:40</span><p>Keep an eye on Mia about the venue. Check every hour from 9 to 21, and only tell me when she replies. Stop when she replies or after 31 December.</p></div>
      <div class="msg fish"><span class="meta">Fishball · 08:41</span><p>Set up. I’ll check Gmail, Slack and Calendar in a new session each hour between 09:00 and 21:00 Pacific/Auckland. I’ll post here only if a reply matches, then stop the Watch.</p></div>
      ${replyBubble}
      ${found ? "" : `<div class="silent-demo"><strong><span class="x">×</span>No Watch message for empty checks</strong><p>09:00, 10:00, 11:00, 12:00 and 13:00 ran without a qualifying reply. Only the card’s “Recent checks” list records them.</p></div>`}
    </div>
    <div class="chat-note ${found ? "" : "silent"}">${esc(statusNote)}</div>
    ${composer}`;
}
function render() {
  document.body.dataset.theme = state.theme;
  document.documentElement.dataset.theme = state.theme;
  $("theme-btn").textContent = state.theme === "dark" ? "Light" : "Dark";
  document.querySelectorAll("[data-scenario]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.scenario === state.scenario)));
  $("scenario-caption").textContent = SCENARIOS[state.scenario];
  const life = currentLifecycle();
  const selectedLegacy = state.panel === "legacy";
  const panel = state.panel ? (selectedLegacy ? legacyPanel() : detailPanel(life)) : "";
  $("board-pane").innerHTML = `
    <header class="board-head">
      <div class="crumb">${icon("fish")}Home / Acme / Offsite planning</div>
      <div class="project-title"><h1>Offsite planning</h1><span class="pill">Project</span></div>
      <div class="project-meta"><span>4 tasks · 3 open</span><span>·</span><span>Watching 2</span></div>
    </header>
    <div class="section-head"><h2>Watching (2)</h2><span class="watch-sub">Watch tasks are a separate kind, not a status</span></div>
    <div class="watch-card-wrap">${watchCard(life)}${state.panel && !selectedLegacy ? panel : ""}${legacyCard(selectedLegacy)}${selectedLegacy ? panel : ""}</div>
  `;
  $("chat-pane").innerHTML = chatPane(life);
  document.querySelectorAll("[data-card]").forEach((card) => {
    card.addEventListener("click", (event) => {
      if (event.target.closest("[data-action]")) return;
      const cardName = card.dataset.card;
      state.panel = state.panel === cardName ? null : cardName;
      if (cardName === "legacy") state.scenario = "legacy";
      render();
    });
    card.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.target.closest("[data-action]")) return;
      event.preventDefault();
      card.click();
    });
  });
}
function announce(text) { $("announce").textContent = ""; requestAnimationFrame(() => { $("announce").textContent = text; }); }
function toast(text) {
  document.querySelector(".toast")?.remove();
  const el = document.createElement("div"); el.className = "toast"; el.textContent = text; document.body.append(el);
  setTimeout(() => el.remove(), 2600);
}
document.addEventListener("click", (event) => {
  const scenario = event.target.closest("[data-scenario]");
  if (scenario) {
    state.scenario = scenario.dataset.scenario; state.paused = false; state.dropped = false; state.quote = null;
    state.panel = state.scenario === "legacy" ? "legacy" : "watch";
    render(); announce(SCENARIOS[state.scenario]); return;
  }
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (!action) return;
  if (action === "toggle-panel") { state.panel = state.panel ? null : "watch"; render(); }
  if (action === "pause-resume") {
    if (state.scenario === "reply") return;
    state.paused = !state.paused; state.scenario = state.paused ? "paused" : "active"; render();
    announce(state.paused ? "Watch paused." : "Watch resumed; next check will run at the next future occurrence.");
  }
  if (action === "quote-edit") { state.quote = "About the Watch “Mia — venue reply”: "; render(); toast("Quoted into the chat composer — tell Fishball what to change."); }
  if (action === "convert") { state.quote = "Convert the legacy Watch “Dispatch mail” to scheduled checks: "; render(); toast("Quoted into the chat composer — Fishball will ask for the missing fields."); }
  if (action === "drop") {
    if (state.dropped) return;
    state.dropped = true; render(); toast("Watch dropped in this mockup; its Host schedule would be paused.");
  }
});
$("theme-btn").addEventListener("click", () => { state.theme = state.theme === "dark" ? "light" : "dark"; render(); });
if (!SCENARIOS[state.scenario]) state.scenario = "active";
if (state.scenario === "legacy") state.panel = "legacy";
render();
