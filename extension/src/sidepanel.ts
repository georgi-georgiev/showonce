import { parseSkill, sanitizeEvents, type Param } from "@showonce/skill";
import { newReview, renderReview, reviewAction, reviewChange, reviewInput, reviewMarkdown, reviewValues, reviewValid, syncReview, testFromRun, type Review } from "./review";
import { api, clearToken, DEFAULT_API, getConfig, setConfig } from "./api";
import type { RecordedEvent, RunState } from "./messages";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const send = <T = any>(m: object) => chrome.runtime.sendMessage(m) as Promise<T>;

type Tab = "record" | "library" | "run";
let tab: Tab = "record";
let authed = false;
let apiUrl = DEFAULT_API;
let rec = { recording: false, count: 0 };
// What the person is about to send for generation: shown first, so nothing leaves the browser unseen.
let outgoing: { events: RecordedEvent[]; ai: boolean } | null = null;
let draft: Review | null = null;
const library = () => ({ names: skills.filter(s => s.mine).map(s => s.name as string) });
let skills: any[] = [];
let sel: { versionId: string; name: string; skillId: string; params: Param[]; values: Record<string, string>; request: string; note?: string } | null = null;
let run: RunState = { status: "idle", total: 0, log: [] };
let loginErr = "";
let fast = false;                                   // "Run fast": skip the pause before each action (default: watch mode)

async function boot() {
  const cfg = await getConfig(); apiUrl = cfg.apiUrl; authed = !!cfg.token;
  $("who").textContent = cfg.email ?? ""; $("logout").hidden = !authed; $("nav").hidden = !authed;
  fast = (await chrome.storage.local.get("watch")).watch === false;
  const s = await send<{ run: RunState }>({ t: "run:state" }); run = s?.run ?? run;
  if (run.status !== "idle") tab = "run";
  render();
}

function render() {
  document.querySelectorAll<HTMLButtonElement>("nav button").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
  $("dot").classList.toggle("live", rec.recording);
  const el = $("app");
  if (!authed) return void (el.innerHTML = `
    <h3>Sign in to ShowOnce</h3>
    <label class="m">Server</label><input id="url" value="${esc(apiUrl)}">
    <label class="m">Email</label><input id="email" type="email" autocomplete="username">
    <label class="m">Password</label><input id="pw" type="password" autocomplete="current-password">
    <p class="err" role="alert">${esc(loginErr)}</p>
    <button class="btn pri" data-act="login">Log in</button> <button class="btn" data-act="register">Create account</button>`);
  if (tab === "record") return void (el.innerHTML = renderRecord());
  if (tab === "library") return void (el.innerHTML = renderLibrary());
  el.innerHTML = renderRun();
}

/** One plain line per recorded event, exactly what the server is given (it applies the same allowlist again). */
function describeEvent(e: RecordedEvent): string {
  const what = e.name ? ` “${e.name}”` : "";
  if (e.kind === "navigate") return `Opened ${e.url}`;
  if (e.kind === "input") return `Typed “${e.value ?? ""}” into ${e.role ?? "field"}${what}`;
  if (e.kind === "select") return `Chose “${e.value ?? ""}” in ${e.role ?? "list"}${what}`;
  if (e.kind === "key") return `Pressed Enter in ${e.role ?? "page"}${what}`;
  return `Clicked ${e.role ?? "element"}${what}`;
}
function renderOutgoing(o: { events: RecordedEvent[]; ai: boolean }) {
  const list = sanitizeEvents(o.events);
  return `<h4>Before the skill is built</h4>
    <p>You recorded ${list.length} step${list.length === 1 ? "" : "s"}. To write the skill from them, this is what is sent to ShowOnce's server, and, if you leave AI on, on to an AI service:</p>
    <ol class="sendlist">${list.map(e => `<li>${esc(describeEvent(e))}</li>`).join("")}</ol>
    <p class="m">Passwords, card numbers and one-time codes were never recorded. Check the typed values above: they are sent as shown.</p>
    <label class="chk"><input type="checkbox" id="useai" ${o.ai ? "checked" : ""}> Use AI to write the skill</label>
    <p class="m">Turn it off to build the skill with fixed rules on the server: nothing is sent to an AI service, and the result is plainer.</p>
    <div class="acts"><button class="btn pri" data-act="rec-build">Build the skill</button><button class="btn" data-act="rec-discard">Discard recording</button></div>`;
}
function renderRecord() {
  if (rec.recording) return `<h4><span class="err">Recording</span></h4><p>${rec.count} events captured. Do the task once in the tab, then stop.</p>
    <p class="m">Passwords, card fields and secrets are skipped. Only committed field values are kept, never raw keystrokes.</p>
    <button class="btn pri" data-act="rec-stop">Stop and generate</button>`;
  if (outgoing) return renderOutgoing(outgoing);
  if (draft) return renderReview(draft, library());
  return `<h4>Record a task</h4><p class="m">Open the site and sign in first. Press Record, do the task once, then stop.</p>
    <button class="btn pri" data-act="rec-start">Start recording</button>
    <p class="err" id="recerr"></p>
`;
}

/** Same strip as the web app, built only from enum values (never page text), so nothing needs escaping. */
function strip(body: unknown): string {
  const b = (body ?? {}) as { steps?: { id: string; action: string; risk?: string }[]; checkpoints?: { after: string }[] };
  const cps = new Set((b.checkpoints ?? []).map(c => c.after));
  if (!b.steps?.length) return "";
  const ticks = b.steps.map(s => {
    const cls = s.risk && s.risk !== "none" ? "risk" : s.action === "navigate" ? "nav" : "";
    const h = s.action === "navigate" ? "h1" : s.action === "type" ? "h3" : "h2";
    return `<i><s class="${cls} ${h}"></s><u class="${cps.has(s.id) ? "cp" : ""}"></u></i>`;
  }).join("");
  const cap = `${b.steps.length} steps, ${cps.size} ${cps.size === 1 ? "check" : "checks"}`;
  const tip = "Each bar is one step: tall = typing, short grey = page load, red = risky. A green dot marks a checkpoint that verifies the result.";
  return `<span class="stripwrap" title="${tip}"><span class="strip" role="img" aria-label="${b.steps.length} steps, ${cps.size} checkpoints">${ticks}</span><small class="cap">${cap}</small></span>`;
}

function renderLibrary() {
  return `<button class="btn" data-act="reload">Refresh</button> <a href="${esc(apiUrl)}" target="_blank">Open web app</a>
    ${skills.map(s => `<div class="card row"><div class="top"><div><b>${esc(s.name)}</b> <span class="m">v${s.latest?.number ?? "?"}${s.mine ? "" : ", shared by " + esc(s.owner)}</span>${s.attention ? ` <span class="err" title="Your last run did not finish. The site may have changed.">Needs attention: last run ${esc(s.attention.status)}</span>` : ""}</div>${strip(s.latest?.bodyJson)}</div>
      <div class="acts"><button class="btn pri" data-act="pick" data-id="${esc(s.id)}">Run</button> <button class="btn" data-act="check" data-id="${esc(s.id)}" title="Runs it now in this tab with its example values to see whether it still works. Risky steps still ask first.">Check</button> <a href="${esc(apiUrl)}/skills/${esc(s.id)}" target="_blank">Edit or share</a> <span style="flex:1"></span> <button class="btn ghost" data-act="delete" data-id="${esc(s.id)}">${s.mine ? "Delete" : "Remove"}</button></div></div>`).join("") || `<div class="empty"><b>Nothing recorded yet</b><span class="m">Use the Record tab, do the task once, and save it here.</span></div>`}`;
}

/** Turn the runner's technical pause reason into a sentence. The raw text stays available under "Details". */
function explain(msg: string | undefined): string {
  const raw = msg ?? "";
  const lw = /^login_required: (\S+)/.exec(raw);
  if (lw) return `${esc(lw[1])} is asking you to sign in, so the skill can't continue. Sign in in the tab (ShowOnce never types passwords), then choose Retry step.`;
  const m = /^(not_found|ambiguous|obscured)\b[:\s]*(.*)$/s.exec(raw);
  const what = (j: string) => { try { const t = JSON.parse(j) as { role?: string; name?: string; text?: string; href?: string }; const n = t.name ?? t.text; return `the ${t.role ?? "element"}${n ? ` “${n}”` : ""}${!n && t.href ? ` linking to ${t.href}` : ""}`; } catch { return "the element"; } };
  if (m?.[1] === "not_found") return `Couldn't find ${what(m[2])} on this page.`;
  if (m?.[1] === "ambiguous") return `Found more than one match for ${what(m[2].replace(/^\d+ matches for /, ""))}, so it didn't guess.`;
  if (m?.[1] === "obscured") return `${what("{}")} is covered by something else on the page (${esc(m[2])}).`;
  const cp = /^Checkpoint failed: (.*?) \[expected (.*?)\] \(observed (.*)\)$/s.exec(raw);
  if (cp) return `A check didn't pass: ${esc(cp[1])}<br>Expected ${esc(cp[2])}.<br>The page is at ${seen(cp[3])}.`;
  if (/^Page not responding/i.test(raw)) return "The page isn't responding. It may not have finished loading, or it was replaced by an error page.";
  return raw || "The run stopped for a check.";
}
/** The runner reports "path?query | page heading"; show it as two readable parts. */
const seen = (obs: string | undefined) => { const [path, title] = (obs ?? "").split(" | "); return `<code>${esc(path || "an unknown page")}</code>${title ? ` titled “${esc(title)}”` : ""}`; };
const label = (n: string) => n.replace(/_/g, " ").replace(/^./, c => c.toUpperCase());

/** One input per parameter, matched to its type: tick box for booleans, dropdown for enums with options, text otherwise. */
function field(p: Param, i: number): string {
  const v = sel!.values[p.name] ?? "";
  const hint = `<div class="hint">${esc(p.description)}</div>`;
  if (p.type === "boolean") return `<label class="chk"><input type="checkbox" id="p${i}" data-param="${esc(p.name)}" ${/^(true|yes|1|on)$/i.test(v) ? "checked" : ""}> ${esc(label(p.name))}</label>${hint}`;
  if (p.type === "enum" && p.options?.length) return `<label for="p${i}">${esc(label(p.name))}</label><select id="p${i}" data-param="${esc(p.name)}"><option value="">Choose…</option>${p.options.map(o => `<option value="${esc(o)}" ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>${hint}`;
  return `<label for="p${i}">${esc(label(p.name))}</label><input id="p${i}" data-param="${esc(p.name)}" value="${esc(v)}" placeholder="${esc(p.example ?? "")}">${hint}`;
}

function renderRun() {
  const active = ["running", "awaiting_confirmation", "paused"].includes(run.status);
  if (run.status === "idle") {
    if (!sel) return `<div class="empty"><b>No skill selected</b><span class="m">Choose one in the Library tab to run it.</span></div>`;
    return `<div class="card"><h4>${esc(sel.name)}</h4>
      ${sel.params.map((p, i) => field(p, i)).join("") || `<p class="m">This skill takes no inputs.</p>`}
      ${sel.params.length > 1 ? `<details><summary>Fill the fields from a sentence</summary>
        <label for="req">Describe what you want, for example “September invoices”</label><input id="req" value="${esc(sel.request)}">
        <button class="btn" data-act="fill">Fill fields</button>${sel.note ? `<p class="m">${esc(sel.note)}</p>` : ""}</details>` : ""}
      <label class="chk"><input type="checkbox" id="fast" ${fast ? "checked" : ""}> Run fast</label><div class="hint">Off by default: the page shows each action for a moment before it happens, with a Stop button.</div>
      <button class="btn pri block" data-act="start">Run</button></div>`;
  }
  const done = run.log.filter(l => l.status === "ok").length;
  const head = `<div class="rhead"><h4>${esc(run.skill ?? "")}</h4><span class="pill ${esc(run.status)}">${esc(run.status.replace("_", " "))}</span></div>`;
  const progress = run.status === "running" ? `<div class="prog" aria-hidden="true"><i style="width:${run.total ? Math.min(100, Math.round(done / run.total * 100)) : 8}%"></i></div>
      <div class="acts"><span class="m">${run.total ? `Step ${Math.min(done + 1, run.total)} of ${run.total}` : "Running"}</span><span style="flex:1"></span><button class="btn dng" data-act="stop" title="Cancels the run. A step already sent to the page may still have taken effect.">Stop</button></div>` : "";
  const banner = run.status === "awaiting_confirmation" && run.pending
    ? `<div class="banner hold"><b>Confirm ${esc(run.pending.risk)} action</b><p>${esc(run.pending.description)}${run.pending.label ? ` Button: “${esc(run.pending.label)}”.` : ""}</p>
       <div class="acts"><button class="btn dng" data-act="confirm-yes">Yes, do it</button><button class="btn" data-act="confirm-no">No</button></div></div>`
    : run.status === "paused" && run.choice ? `<div class="banner hold"><b>Paused</b><p>${esc(run.choice.prompt)}</p>
       <ol class="opts">${run.choice.options.map((o, i) => `<li><button class="btn opt" data-act="choose" data-i="${i}"><span class="num">${i + 1}</span><span>${esc(o.label)}${o.hint ? `<small>${esc(o.hint)}</small>` : ""}</span></button></li>`).join("")}</ol>
       <p class="m">Each option is numbered on the page. Choosing one uses it for this run; you can then save it into the skill.</p>
       <div class="acts"><button class="btn" data-act="retry">Retry step</button><button class="btn" data-act="abort">Abort</button></div>
       <details><summary>Details</summary><code>${esc(run.message ?? "")}</code></details></div>`
    : run.status === "paused" ? `<div class="banner hold"><b>Paused</b><p>${explain(run.message)}</p><p class="m">${/^login_required/.test(run.message ?? "") ? "Your session may have expired. Once you're signed in, the run carries on from this step." : /^Checkpoint failed/.test(run.message ?? "") ? "If the page is right and only the check is too strict (for example the site redirected), edit the check on the website. Otherwise fix the page, then retry." : "Fix the page if needed (close a popup, scroll, sign in), then retry the step."}</p>
       ${run.acted ? `<p class="m">This step already sent its action to the page, so it was not repeated. <b>Check again</b> only re-checks the result. <b>Repeat the step</b> performs the action once more.</p>` : ""}
       <div class="acts">${run.acted ? `<button class="btn pri" data-act="retry">Check again</button><button class="btn" data-act="redo">Repeat the step</button>` : `<button class="btn pri" data-act="retry">Retry step</button>`}<button class="btn" data-act="abort">Abort</button></div>
       <details><summary>Details</summary><code>${esc(run.message ?? "")}</code></details></div>` : "";
  const end = !active && run.message ? `<p class="${run.status === "succeeded" ? "ok" : "err"}">${esc(run.message)}</p>` : "";
  const repairs = !active && run.repairs?.length ? `<div class="banner"><b>Update the skill?</b><p>This run used a different element than the skill names:</p>
      <ul class="m">${run.repairs.map(r => `<li>${esc(r.description)}: ${esc(r.was)} → ${esc(r.now)}</li>`).join("")}</ul>
      <div class="acts"><button class="btn pri" data-act="save-repairs">Save as a new version</button><button class="btn" data-act="dismiss-repairs">No thanks</button></div><p class="err" id="repairerr"></p></div>` : "";
  const again = !active ? (run.dry ? `<button class="btn block" data-act="back-to-draft">Back to the draft</button>` : `${repairs}<button class="btn block" data-act="again">Run again</button>`) : "";
  return `${head}${progress}${banner}${end}
    <ol class="steps">${run.log.map(l => `<li class="step"><span class="n ${esc(l.status)}" role="img" aria-label="${esc(l.status.replace("_", " "))}"></span><div>${esc(l.description)}${l.detail && !/^Checkpoint failed/.test(l.detail) ? `<small>${esc(l.detail)}</small>` : ""}
      ${(l.checkpoints ?? []).map(c => `<small class="${c.passed ? "ok" : "err"}">${c.passed ? "Passed" : "Failed"}: ${esc(c.description)}${c.passed ? "" : `<br>Expected ${esc(c.expected ?? "something else")}. Saw ${seen(c.observed)}.`}</small>`).join("")}</div></li>`).join("")}</ol>${again}`;
}

/** Turn a recording into a reviewable draft. Keeps the events so "Try again" can regenerate without recording again. */
async function generateDraft(events: RecordedEvent[], useAi = true) {
  if (draft?.status === "generating") return;            // a double click on Try again must not start two generations
  draft = newReview({ status: "generating", events, useAi }); render();
  try {
    const g = await (await api()).skills.generate({ events, useAi });
    const p = parseSkill(g.markdown); const skill = p.ok ? p.skill : p.draft;
    draft = skill ? newReview({ status: "ready", events, useAi, doc: { frontmatter: skill.frontmatter, instructions: skill.instructions, body: skill.body }, notes: [g.source === "llm" ? "Written by AI from your recording." : "Built from your recording with fixed rules (no AI was used).", ...g.notes] })
      : newReview({ status: "failed", events, useAi, error: "The recording couldn't be turned into a skill. Try again, or record the task once more." });
  } catch (err) { draft = newReview({ status: "failed", events, useAi, error: (err as Error).message }); }
  render();
}
async function loadSkills() { skills = await (await api()).skills.list(); }
async function auth(kind: "login" | "register") {
  const url = ($("url") as HTMLInputElement).value.trim(); const email = ($("email") as HTMLInputElement).value; const password = ($("pw") as HTMLInputElement).value;
  await setConfig({ apiUrl: url }); apiUrl = url; loginErr = "";
  try { const r = await (await api()).auth[kind]({ email, password }); await setConfig({ token: r.token, email: r.user.email }); await boot(); await loadSkills().catch(() => {}); render(); }
  catch (e) { loginErr = String((e as Error).message); render(); }
}

document.addEventListener("input", e => {
  const t = e.target as HTMLInputElement;
  if (draft && t.dataset.rv) { draft = reviewInput(draft, t); syncReview(draft, library()); /* no re-render: keeps focus and caret */ }
  if (t.dataset.param && sel) sel.values[t.dataset.param] = t.type === "checkbox" ? String(t.checked) : t.value;
  if (t.id === "req" && sel) sel.request = t.value;
  if (t.id === "fast") { fast = t.checked; chrome.storage.local.set({ watch: !fast }); }
});
document.addEventListener("change", e => {
  const t0 = e.target as HTMLElement; if (t0?.id === "useai" && outgoing) { outgoing.ai = (t0 as HTMLInputElement).checked; return; }
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  if (draft && t.dataset?.rvs) {
    const y = window.scrollY; const again = `[data-rvs="${t.dataset.rvs}"]${t.dataset.i !== undefined ? `[data-i="${t.dataset.i}"]` : ""}`;
    draft = reviewChange(draft, t, m => confirm(m)); render(); window.scrollTo(0, y);
    document.querySelector<HTMLElement>(again)?.focus();   // keep the keyboard user's place after the re-render
  }
});
// <details> add-forms: remember which are open so a re-render does not close the one being filled in
document.addEventListener("toggle", e => {
  const d = e.target as HTMLDetailsElement; const f = d.dataset?.form; if (!draft || !f) return;
  if (d.open) draft.open = f; else if (draft.open === f) draft.open = undefined;
}, true);
document.addEventListener("click", async e => {
  const tabBtn = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]");
  if (tabBtn) { tab = tabBtn.dataset.tab as Tab; if (tab === "library") await loadSkills().catch(() => {}); return render(); }
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-act]"); if (!b) return;
  const act = b.dataset.act!;
  try {
    if (act === "login" || act === "register") return await auth(act);
    if (act === "rec-start") { const r = await send({ t: "rec:start" }); if (!r.ok) return void ($("recerr").textContent = r.error); draft = null; rec = { recording: true, count: 1 }; return render(); }
    if (act === "rec-stop") {
      const { events } = await send<{ events: RecordedEvent[] }>({ t: "rec:stop" }); rec = { recording: false, count: 0 };
      outgoing = { events, ai: true }; return render();
    }
    if (act === "rec-build" && outgoing) { const o = outgoing; outgoing = null; return void (await generateDraft(o.events, o.ai)); }
    if (act === "rec-discard") { outgoing = null; return render(); }
    if (act === "dev-click") { const r = await send({ t: "dev:clickTest" }); $("devout").textContent = JSON.stringify(r, null, 1); return; }
    if (act === "discard" || act === "rv-discard") { draft = null; return render(); }
    if (act === "rv-retry" && draft?.events) return void (await generateDraft(draft.events, draft.useAi !== false));
    if (act.startsWith("rv-") && draft) { const y = window.scrollY; draft = reviewAction(draft, act, b, m => confirm(m)); render(); window.scrollTo(0, y); return; }
    if (act === "test" && draft) {
      if (!reviewValid(draft)) return;
      const v = reviewValues(draft);
      if ("gaps" in v) { draft.msg = `Cannot test: add an example value for ${v.gaps.join(", ")}.`; return render(); }
      draft.msg = undefined; draft.test = undefined; draft.testing = reviewMarkdown(draft);
      const out = await send<{ ok: boolean; error?: string }>({ t: "run:start-draft", markdown: reviewMarkdown(draft), values: v.values });
      if (!out.ok) { draft.msg = "Cannot test: " + (out.error ?? "unknown error"); return render(); }
      return;
    }
    if (act === "back-to-draft") { run = { status: "idle", total: 0, log: [] }; tab = "record"; return render(); }
    if (act === "save" && draft) {
      const d = draft; if (!reviewValid(d)) return;
      try { await (await api()).skills.saveVersion({ markdown: reviewMarkdown(d) }); draft = null; await loadSkills(); tab = "library"; return render(); }
      catch (err) { d.msg = (err as Error).message; return render(); }
    }
    if (act === "reload") { await loadSkills(); return render(); }
    if (act === "delete") {
      const s = skills.find(x => x.id === b.dataset.id); if (!s) return;
      if (!confirm(s.mine ? `Delete "${s.name}" with all versions, shares and run history? This cannot be undone.` : `Remove "${s.name}" from your library? The owner keeps it.`)) return;
      await (await api()).skills.delete({ id: s.id });
      if (sel?.skillId === s.id) sel = null;
      await loadSkills(); return render();
    }
    if (act === "check") {
      const s = skills.find(x => x.id === b.dataset.id); if (!s?.latest) return;
      const params: Param[] = (s.latest.bodyJson as any).params ?? [];
      const values: Record<string, string> = {}; for (const p of params) { const v = p.type === "enum" ? (p.example && p.options?.includes(p.example) ? p.example : p.options?.[0]) : p.example; if (v) values[p.name] = v; }
      const out = await send<{ ok: boolean; error?: string }>({ t: "run:start", versionId: s.latest.id, values });
      if (!out.ok) $("app").insertAdjacentHTML("afterbegin", `<p class="err">Cannot check: ${esc(out.error ?? "unknown error")}</p>`);
      return;
    }
    if (act === "again") { run = { status: "idle", total: 0, log: [] }; return render(); }
    if (act === "pick") {
      const s = skills.find(x => x.id === b.dataset.id); if (!s?.latest) return;
      const params: Param[] = (s.latest.bodyJson as any).params ?? [];
      sel = { versionId: s.latest.id, name: s.name, skillId: s.id, params, values: {}, request: "" }; tab = "run"; run = run.status === "idle" ? run : { status: "idle", total: 0, log: [] }; return render();
    }
    if (act === "fill" && sel) {
      const r = await (await api()).skills.fillParams({ request: sel.request, params: sel.params.map(p => ({ name: p.name, type: p.type, description: p.description, options: p.options })), today: new Date().toISOString().slice(0, 10) });
      Object.assign(sel.values, r.values);
      sel.note = r.missing.length ? `Please provide: ${r.missing.join(", ")} (not guessed).` : "Check the values, then run."; return render();
    }
    if (act === "start" && sel) { run = { status: "running", total: 0, log: [] }; const r = await send({ t: "run:start", versionId: sel.versionId, values: sel.values }); if (!r.ok) { run = { status: "failed", total: 0, log: [], message: r.error }; } return render(); }
    if (act === "stop") return void (await send({ t: "run:stop" }));
    if (act === "confirm-yes" || act === "confirm-no") return void (await send({ t: "run:confirm", ok: act === "confirm-yes" }));
    if (act === "retry" || act === "abort" || act === "redo") return void (await send({ t: "run:decide", decision: act }));
    if (act === "choose") return void (await send({ t: "run:decide", decision: `use:${b.dataset.i}` }));
    if (act === "dismiss-repairs") return void (await send({ t: "run:dismiss-repairs" }));
    if (act === "save-repairs") { const r = await send<{ ok: boolean; error?: string }>({ t: "run:save-repairs" }); if (!r.ok) { const el = document.getElementById("repairerr"); if (el) el.textContent = r.error ?? "Could not save"; } else await loadSkills().catch(() => {}); return; }
  } catch (err) { $("app").insertAdjacentHTML("afterbegin", `<p class="err">${esc((err as Error).message)}</p>`); }
});
$("logout").onclick = async () => { await clearToken(); authed = false; $("who").textContent = ""; $("logout").hidden = true; $("nav").hidden = true; render(); };

chrome.runtime.onMessage.addListener((m: any) => {
  if (m.t === "rec:update") { rec = { recording: m.recording, count: m.count }; if (tab === "record" && !draft) render(); }
  if (m.t === "run:update") { run = m.run;
    if (run.dry && draft?.doc && !["running", "awaiting_confirmation", "paused"].includes(run.status) && draft.testing === reviewMarkdown(draft)) draft.test = testFromRun(run, draft.doc);   // ignore a result for a draft that was edited meanwhile
 if (tab !== "run") tab = "run"; render(); }
});
void boot().then(async () => { if (authed) { await loadSkills().catch(() => {}); render(); } });
