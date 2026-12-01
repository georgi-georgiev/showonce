// Guided review of a generated skill, in the side panel. Plain-language and fully editable.
// All editing rules live in @showonce/skill (edit.ts), shared with the web editor. This file only renders and routes events.
// Dependency-free DOM: every dynamic string goes through esc().
import {
  addCheck, addParam, addStep, anchorSteps, anchorAfter, assertText, assertValue, canRemoveOrigin, issuesFor, lintSkill, moveStep, needsRiskConfirm, paramNameError, parseOrigin, parseSkill,
  PARAM_TYPES, RISK_LABELS, ROLES, STEP_KINDS, removeCheck, removeParam, removeStep, serializeSkill, setCheck, setCheckValue, setDescription, setName, setParam, setStep, targetText, uses,
  type Check, type Doc, type Issue, type Param, type Step, type StepKind,
} from "@showonce/skill";
import type { RecordedEvent, RunState } from "./messages";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const NOT_TESTED = "Not tested yet. Test it runs the steps once in this tab, with the example values. Nothing is saved. Risky steps still ask first.";
export type Mark = "ok" | "failed" | "skipped" | "declined" | "pending";
export interface Review {
  doc?: Doc;                                    // absent while generating or when generation failed
  notes: string[];
  status: "generating" | "ready" | "failed";
  error?: string;
  events?: RecordedEvent[];                     // kept so "Try again" can regenerate without recording again
  useAi?: boolean;                              // the choice made before generating, kept for "Try again"
  test?: { ok: boolean; message: string; marks: Record<string, Mark> };   // cleared by any edit
  msg?: string;                                 // transient message under the action bar
  open?: string;                                // which add-form is expanded
  text?: string;                                // Advanced text being edited; only used once applied (never silently)
  testing?: string;                             // markdown that Test it was started on, so a late result is not shown for an edited draft
  form: { kind: StepKind; role: string; name: string; value: string; url: string; desc: string };
  cform: { after: string; kind: Check["assert"]["kind"]; text: string; role: string; desc: string };
  pform: { name: string; type: Param["type"]; label: string };
  site: string;
}
export interface Library { names: string[] }

export const newReview = (p: Partial<Review> = {}): Review => ({
  notes: [], status: "generating",
  form: { kind: "click", role: "button", name: "", value: "", url: "", desc: "" },
  cform: { after: "", kind: "text_visible", text: "", role: "heading", desc: "" },
  pform: { name: "", type: "string", label: "" }, site: "", ...p,
});

export const reviewMarkdown = (r: Review) => (r.doc ? serializeSkill(r.doc) : "");
const check = (r: Review) => { const md = reviewMarkdown(r); return md ? parseSkill(md) : null; };
const dirty = (r: Review) => r.text !== undefined && r.text !== reviewMarkdown(r);
export const reviewValid = (r: Review) => !!check(r)?.ok && !dirty(r);

/** Example values for a test run; `gaps` lists required inputs that have none. */
export function reviewValues(r: Review): { values: Record<string, string> } | { gaps: string[] } {
  const values: Record<string, string> = {}; const gaps: string[] = [];
  for (const p of r.doc?.body.params ?? []) {
    const v = p.type === "enum" ? (p.example && p.options?.includes(p.example) ? p.example : p.options?.[0]) : p.example;
    if (v) values[p.name] = v; else if (p.required && p.type !== "boolean") gaps.push(p.name);
  }
  return gaps.length ? { gaps } : { values };
}

/** Turn a finished dry run into per-step marks. */
export function testFromRun(run: RunState, doc: Doc): Review["test"] {
  const marks: Record<string, Mark> = {};
  for (const s of doc.body.steps) marks[s.id] = "pending";
  for (const l of run.log) marks[l.stepId] = l.status === "ok" ? "ok" : l.status === "skipped" ? "skipped" : l.status === "declined" ? "declined" : l.status === "running" ? "pending" : "failed";
  const declined = run.log.findIndex(l => l.status === "declined");
  if (declined >= 0) return { ok: false, marks, message: `Test stopped: you declined step ${declined + 1}, so nothing was clicked there. Run the test again and confirm it to check the rest.` };
  const bad = run.log.findIndex(l => l.status !== "ok" && l.status !== "skipped");
  const ok = run.status === "succeeded";
  return { ok, marks, message: ok ? "Test passed: every step and check worked." : `Test failed${bad >= 0 ? ` at step ${bad + 1}` : ""}: ${run.message ?? run.status}` };
}

const plain = (i: Issue) =>
  /^frontmatter\.name/.test(i.path) ? "Use lowercase letters, numbers and dashes in the name." :
  /^frontmatter\.description/.test(i.path) ? "Describe what it does in a sentence (at least 10 characters)." :
  i.message.endsWith("never used") ? "Not used by any step yet" : i.message;
const isWarning = (i: Issue) => i.message.endsWith("never used");
const itemIssues = (list: Issue[]) => list.map(i => `<div class="${isWarning(i) ? "m" : "err"}" data-issue="${isWarning(i) ? "warning" : "error"}">${esc(plain(i))}</div>`).join("");
const opts = (map: Record<string, string>, cur: string) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}" ${k === cur ? "selected" : ""}>${esc(v)}</option>`).join("");
const GLYPH: Record<Mark, string> = { ok: "✓", failed: "✗", skipped: "–", declined: "–", pending: "·" };

/** Issues that belong to no list item (name, description, structure). */
function restIssues(d: Doc, issues: Issue[]): Issue[] {
  const claimed = new Set<Issue>();
  for (const [kind, keys] of [["params", d.body.params.map(p => p.name)], ["steps", d.body.steps.map(s => s.id)], ["checkpoints", d.body.checkpoints.map(c => c.id)]] as const)
    keys.forEach((k, i) => issuesFor(issues, kind, k, i).forEach(x => claimed.add(x)));
  return issues.filter(i => !claimed.has(i));
}

export function renderReview(r: Review, lib: Library): string {
  if (r.status === "generating") return `<h4>Building your skill…</h4><p class="m">Turning the recording into steps. This takes a few seconds.</p>`;
  if (r.status === "failed" || !r.doc) return `<h4>Couldn't build a skill</h4><p class="err">${esc(r.error ?? "Something went wrong while generating.")}</p>
    <div class="acts">${r.events ? `<button class="btn pri" data-act="rv-retry">Try again</button>` : ""}<button class="btn" data-act="rv-discard">Discard</button></div>`;
  const d = r.doc, body = d.body, res = check(r);
  const issues: Issue[] = res?.issues ?? [];
  const item = (kind: "params" | "steps" | "checkpoints", key: string, i: number) => `<div data-iss="${kind}:${esc(key)}" data-i="${i}">${itemIssues(issuesFor(issues, kind, key, i))}</div>`;
  const rest = restIssues(d, issues);
  const lint = res?.ok ? lintSkill(body) : [];
  const booleans = body.params.filter(p => p.type === "boolean");
  const marks = r.test?.marks;
  const sec = (title: string, hint: string) => `<h5 class="rvh">${title}</h5><p class="m rvhint">${hint}</p>`;

  const params = body.params.map((p, i) => `<div class="card" data-param-row="${esc(p.name)}">
      <div class="rvtop"><code>${esc(p.name)}</code><select aria-label="Type of ${esc(p.name)}" data-rvs="param-type" data-i="${i}">${opts(PARAM_TYPES, p.type)}</select></div>
      <input aria-label="Label for ${esc(p.name)}" placeholder="Label shown when running" data-rv="param-label" data-i="${i}" value="${esc(p.description)}">
      <input aria-label="Example for ${esc(p.name)}" placeholder="Example value" data-rv="param-example" data-i="${i}" value="${esc(p.example ?? "")}">
      ${p.type === "enum" ? `<input aria-label="Choices for ${esc(p.name)}" placeholder="Choices, separated by commas" data-rv="param-options" data-i="${i}" value="${esc((p.options ?? []).join(", "))}">` : ""}
      <div class="rvtop"><label class="chk"><input type="checkbox" data-rvs="param-required" data-i="${i}" ${p.required ? "checked" : ""}> Required</label>
        ${uses(body, p.name) ? "" : `<button class="btn ghost" data-act="rv-del-param" data-i="${i}">Remove unused</button>`}</div>
      ${item("params", p.name, i)}</div>`).join("") || `<p class="m">This skill has none.</p>`;

  const steps = body.steps.map((s, i) => {
    const anchored = body.checkpoints.some(c => c.after === s.id);
    const mk = marks?.[s.id];
    return `<li class="card rvstep" data-step="${esc(s.id)}">
      <div class="rvtop">${mk ? `<span class="mark ${mk}" role="img" aria-label="${mk === "ok" ? "worked" : mk === "failed" ? "failed" : mk === "skipped" ? "skipped" : mk === "declined" ? "declined by you" : "not reached"}">${GLYPH[mk]}</span>` : ""}<b>${i + 1}</b>
        <span class="pill">${esc(STEP_KINDS[s.action as StepKind] ?? s.action)}</span><span style="flex:1"></span>
        <button class="btn ghost" aria-label="Move step ${i + 1} up" data-act="rv-up" data-i="${i}" ${i === 0 ? "disabled" : ""}>↑</button>
        <button class="btn ghost" aria-label="Move step ${i + 1} down" data-act="rv-down" data-i="${i}" ${i === body.steps.length - 1 ? "disabled" : ""}>↓</button>
        <button class="btn ghost" aria-label="Delete step ${i + 1}" data-act="rv-del-step" data-i="${i}" ${body.steps.length === 1 ? "disabled" : ""}>Delete</button></div>
      <input aria-label="Step ${i + 1} description" data-rv="step-desc" data-i="${i}" value="${esc(s.description)}">
      <select aria-label="Risk of step ${i + 1}" data-rvs="risk" data-i="${i}">${opts(RISK_LABELS, s.risk)}</select>
      ${booleans.length ? `<select aria-label="Condition of step ${i + 1}" data-rvs="when" data-i="${i}" ${anchored ? "disabled" : ""}><option value="">Always runs</option>${booleans.map(b => `<option value="${esc(b.name)}" ${s.when === b.name ? "selected" : ""}>Only when ${esc(b.description || b.name)} is on</option>`).join("")}</select>` : ""}
      ${s.action === "click" ? `<label class="chk" title="${anchored ? "A check runs after this step, so it can't be skipped" : "Skip instead of stopping when the button isn't on the page"}"><input type="checkbox" data-rvs="step-optional" data-i="${i}" ${s.optional ? "checked" : ""} ${anchored ? "disabled" : ""}> Skip if not found</label>` : ""}
      <details><summary>How it finds this</summary><code>${esc(s.url ?? (targetText(s.target) || "No target"))}${s.value ? ` · value: ${esc(s.value)}` : ""}</code></details>
      ${item("steps", s.id, i)}</li>`;
  }).join("");

  const checks = body.checkpoints.map((c, i) => {
    const at = body.steps.findIndex(s => s.id === c.after) + 1;
    return `<div class="card"><div class="rvtop"><span class="m">After step ${at}: ${esc(assertText(c.assert))}</span><span style="flex:1"></span><button class="btn ghost" aria-label="Delete check ${i + 1}" data-act="rv-del-check" data-i="${i}">Delete</button></div>
      <input aria-label="Check ${i + 1} description" data-rv="check-desc" data-i="${i}" value="${esc(c.description)}">
      <input aria-label="Check ${i + 1} value" title="What the check looks for. Use {{input}} to include an input." data-rv="check-value" data-i="${i}" value="${esc(assertValue(c.assert))}">
      ${item("checkpoints", c.id, i)}${lint.filter(l => l.path === `checkpoints.${c.id}`).map(l => `<p class="warnline" data-issue="weak-check">Weak check: ${esc(l.message)}</p>`).join("")}</div>`;
  }).join("") || `<p class="m">This skill has none.</p>`;

  const f = r.form, cf = r.cform, pf = r.pform, anchors = anchorSteps(body);
  const addStepForm = `<details data-form="step" ${r.open === "step" ? "open" : ""}><summary>+ Add a step</summary><p class="m">Added at the end. Use ↑ ↓ to move it.</p>
      <select aria-label="New step type" data-rvs="f:kind">${opts(STEP_KINDS, f.kind)}</select>
      ${f.kind === "click" || f.kind === "type" ? `<select aria-label="Element type" data-rvs="f:role">${ROLES.map(x => `<option ${x === f.role ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>
        <input aria-label="Element name" placeholder="Its label on the page, e.g. Search" data-rv="f:name" value="${esc(f.name)}">` : ""}
      ${f.kind === "navigate" ? `<input aria-label="Page address" placeholder="${esc(body.allowedOrigins[0] ?? "")}" data-rv="f:url" value="${esc(f.url)}">` : ""}
      ${["type", "press", "wait", "scroll"].includes(f.kind) ? `<input aria-label="Step value" placeholder="${{ type: "Text to type (use {{input}} for an input)", press: "Key, e.g. Enter", wait: "Milliseconds, e.g. 1000", scroll: "Pixels, e.g. 600" }[f.kind as "type"]}" data-rv="f:value" value="${esc(f.value)}">` : ""}
      <input aria-label="New step description" placeholder="Description (optional)" data-rv="f:desc" value="${esc(f.desc)}">
      <button class="btn" data-act="rv-add-step">Add step</button></details>`;
  const addCheckForm = `<details data-form="check" ${r.open === "check" ? "open" : ""}><summary>+ Add a check</summary>
      ${anchors.length ? `<select aria-label="Check runs after" data-rvs="c:after">${anchors.map(s => `<option value="${esc(s.id)}" ${anchorAfter(body, cf.after) === s.id ? "selected" : ""}>After ${body.steps.indexOf(s) + 1}. ${esc(s.description.slice(0, 40))}</option>`).join("")}</select>` : `<p class="err">Every step is conditional or skippable, so a check has nothing to attach to.</p>`}
      <select aria-label="Check type" data-rvs="c:kind"><option value="text_visible" ${cf.kind === "text_visible" ? "selected" : ""}>The page shows some text</option><option value="url_matches" ${cf.kind === "url_matches" ? "selected" : ""}>The address contains…</option><option value="element_exists" ${cf.kind === "element_exists" ? "selected" : ""}>An element exists</option></select>
      <input aria-label="Check value" placeholder="${cf.kind === "text_visible" ? "Text, e.g. {{query}}" : cf.kind === "url_matches" ? "Address part, e.g. /wiki/" : "Its label on the page"}" data-rv="c:text" value="${esc(cf.text)}">
      <input aria-label="Check description" placeholder="Description (optional)" data-rv="c:desc" value="${esc(cf.desc)}">
      <button class="btn" data-act="rv-add-check" ${anchors.length ? "" : "disabled"}>Add check</button></details>`;
  const pErr = paramNameError(pf.name, body.params.map(p => p.name));
  const addInputForm = `<details data-form="input" ${r.open === "input" ? "open" : ""}><summary>+ Add an input</summary>
      <input aria-label="New input name" placeholder="name, e.g. city" data-rv="p:name" value="${esc(pf.name)}">
      <select aria-label="New input type" data-rvs="p:type">${opts(PARAM_TYPES, pf.type)}</select>
      <input aria-label="New input label" placeholder="Label shown when running" data-rv="p:label" value="${esc(pf.label)}">
      <p class="err" id="rv-perr" ${pErr ? "" : "hidden"}>${esc(pErr)}</p><p class="m">Then use it in a step by writing {{${esc(pf.name || "name")}}}.</p>
      <button class="btn" data-act="rv-add-input" ${pf.name && !pErr ? "" : "disabled"}>Add input</button></details>`;

  const sites = `<div class="chips">${body.allowedOrigins.map(o => { const c = canRemoveOrigin(body, o); return `<span class="chip">${esc(o)} <button class="x" aria-label="Remove ${esc(o)}" data-act="rv-rm-site" data-o="${esc(o)}" ${c.ok ? "" : `disabled title="${esc(c.reason)}"`}>✕</button></span>`; }).join("")}</div>
      <div class="rvtop"><input aria-label="Add a site" placeholder="Add a site, e.g. en.wikipedia.org" data-rv="site" value="${esc(r.site)}"><button class="btn" data-act="rv-add-site">Add</button></div>`;

  const valid = reviewValid(r);
  return `<h4>Check your skill</h4>
    <p class="m">This is what ShowOnce recorded, as steps. Fix anything that's off, then test it before you save.</p>
    ${r.notes.filter(n => !/^Weak check:/.test(n)).map(n => `<p class="m">${esc(n)}</p>`).join("")}
    <div class="warn" id="rv-rest" ${rest.length ? "" : "hidden"}>${rest.map(i => `<div class="err">${esc(plain(i))}</div>`).join("")}</div>
    <label for="rv-name">Name</label><input id="rv-name" data-rv="name" value="${esc(d.frontmatter.name)}">
    <label for="rv-desc">What it does</label><input id="rv-desc" data-rv="desc" value="${esc(d.frontmatter.description)}">
    <p class="warnline" id="rv-collide" ${lib.names.includes(d.frontmatter.name) ? "" : "hidden"}>You already have a skill with this name. Saving adds a new version to it. Change the name to keep both.</p>
    ${sec("Sites it may open", "A run can only open pages on these sites.")}${sites}
    ${sec("Inputs", "What you can change each time you run it.")}${params}${addInputForm}
    ${sec("Steps", "What it does, in order. Words in {{braces}} are replaced by your input.")}<ol class="rvlist">${steps}</ol>${addStepForm}
    ${sec("Checks", "The run stops and tells you if one of these isn't true.")}${lint.filter(l => l.path === "checkpoints").map(l => `<p class="warnline" data-issue="weak-check">${esc(l.message)}</p>`).join("")}${checks}${addCheckForm}
    <details class="adv" data-form="adv" ${r.open === "adv" ? "open" : ""}><summary>Advanced: edit as text</summary><textarea id="md" data-rv="adv" spellcheck="false">${esc(r.text ?? reviewMarkdown(r))}</textarea>
      <div id="rv-textbar" ${dirty(r) ? "" : "hidden"}><p class="err">You changed the text. Apply it to use it (this replaces the edits above), or revert. Testing and saving are off until then.</p>
        <div class="acts"><button class="btn" data-act="rv-apply-text">Apply text</button><button class="btn" data-act="rv-revert-text">Revert</button></div></div></details>
    <div class="rvbar"><p id="rv-tested" class="${r.test ? (r.test.ok ? "ok" : "err") : "m"}">${esc(r.test?.message ?? NOT_TESTED)}</p>
      ${r.msg ? `<p class="err">${esc(r.msg)}</p>` : ""}
      <div class="acts"><button class="btn" data-act="test" ${valid ? "" : "disabled"}>Test it</button><button class="btn pri" data-act="save" ${valid ? "" : "disabled"}>Save to library</button><button class="btn" data-act="discard">Discard</button></div></div>`;
}

/** Update the parts that depend on validity without re-rendering, so typing keeps focus and caret. */
export function syncReview(r: Review, lib: Library) {
  const valid = reviewValid(r);
  document.querySelectorAll<HTMLButtonElement>('[data-act="test"],[data-act="save"]').forEach(b => { b.disabled = !valid; });
  const t = document.getElementById("rv-tested"); if (t && !r.test) { t.className = "m"; t.textContent = NOT_TESTED; }
  if (!r.test) document.querySelectorAll(".mark").forEach(m => m.remove());
  const c = document.getElementById("rv-collide"); if (c && r.doc) c.hidden = !lib.names.includes(r.doc.frontmatter.name);
  const bar = document.getElementById("rv-textbar"); if (bar) bar.hidden = !dirty(r);
  const ta = document.getElementById("md") as HTMLTextAreaElement | null; if (ta && !dirty(r) && r.text === undefined && document.activeElement !== ta) ta.value = reviewMarkdown(r);
  if (r.doc) {
    const issues = check(r)?.issues ?? [];
    document.querySelectorAll<HTMLElement>("[data-iss]").forEach(el => { const [kind, ...k] = el.dataset.iss!.split(":"); el.innerHTML = itemIssues(issuesFor(issues, kind as "params", k.join(":"), Number(el.dataset.i))); });
    const rest = restIssues(r.doc, issues); const box = document.getElementById("rv-rest");
    if (box) { box.innerHTML = rest.map(i => `<div class="err">${esc(plain(i))}</div>`).join(""); box.hidden = !rest.length; }
    const names = r.doc.body.params.map(p => p.name); const err = paramNameError(r.pform.name, names);
    const pb = document.querySelector<HTMLButtonElement>('[data-act="rv-add-input"]'); if (pb) pb.disabled = !r.pform.name || !!err;
    const pe = document.getElementById("rv-perr"); if (pe) { pe.textContent = err; pe.hidden = !err; }
  }
}

const idx = (el: HTMLElement) => Number(el.dataset.i);
const edited = (r: Review, doc: Doc): Review => ({ ...r, doc, test: undefined, msg: undefined });

/** Text fields: update the draft silently (the caller must not re-render). */
export function reviewInput(r: Review, el: HTMLInputElement | HTMLTextAreaElement): Review {
  const k = el.dataset.rv ?? ""; const v = el.value; const doc = r.doc; if (!doc) return r;
  const i = idx(el);
  switch (k) {
    case "name": return edited(r, setName(doc, v));
    case "desc": return edited(r, setDescription(doc, v));
    case "step-desc": return edited(r, setStep(doc, i, { description: v }));
    case "param-label": return edited(r, setParam(doc, i, { description: v }));
    case "param-example": return edited(r, setParam(doc, i, { example: v || undefined }));
    case "param-options": return edited(r, setParam(doc, i, { options: v.split(",").map(x => x.trim()).filter(Boolean) }));
    case "check-desc": return edited(r, setCheck(doc, i, { description: v }));
    case "check-value": return edited(r, setCheckValue(doc, i, v));
    case "adv": return { ...r, text: v };
    case "f:name": return { ...r, form: { ...r.form, name: v }, msg: undefined };
    case "f:url": return { ...r, form: { ...r.form, url: v }, msg: undefined };
    case "f:value": return { ...r, form: { ...r.form, value: v }, msg: undefined };
    case "f:desc": return { ...r, form: { ...r.form, desc: v }, msg: undefined };
    case "c:text": return { ...r, cform: { ...r.cform, text: v }, msg: undefined };
    case "c:desc": return { ...r, cform: { ...r.cform, desc: v }, msg: undefined };
    case "p:name": return { ...r, pform: { ...r.pform, name: v.trim() }, msg: undefined };
    case "p:label": return { ...r, pform: { ...r.pform, label: v }, msg: undefined };
    case "site": return { ...r, site: v, msg: undefined };
  }
  return r;
}

/** Selects and checkboxes: the caller re-renders after these. */
export function reviewChange(r: Review, el: HTMLInputElement | HTMLSelectElement, ask: (msg: string) => boolean): Review {
  const k = el.dataset.rvs ?? ""; const v = el.value; const doc = r.doc; if (!doc) return r;
  const i = idx(el); const on = (el as HTMLInputElement).checked;
  switch (k) {
    case "risk": {
      const was = doc.body.steps[i].risk; const next = v as Step["risk"];
      if (needsRiskConfirm(was, next) && !ask(`This step is marked "${RISK_LABELS[was]}", so the runner asks you to confirm before it clicks. Remove that safety check?`)) return { ...r };
      return edited(r, setStep(doc, i, { risk: next }));
    }
    case "when": return edited(r, setStep(doc, i, { when: v || undefined }));
    case "step-optional": return edited(r, setStep(doc, i, { optional: on || undefined }));
    case "param-type": return edited(r, setParam(doc, i, { type: v as Param["type"] }));
    case "param-required": return edited(r, setParam(doc, i, { required: on }));
    case "f:kind": return { ...r, form: { ...r.form, kind: v as StepKind, value: "" }, open: "step" };
    case "f:role": return { ...r, form: { ...r.form, role: v }, open: "step" };
    case "c:kind": return { ...r, cform: { ...r.cform, kind: v as Check["assert"]["kind"], text: "" }, open: "check" };
    case "c:after": return { ...r, cform: { ...r.cform, after: v }, open: "check" };
    case "p:type": return { ...r, pform: { ...r.pform, type: v as Param["type"] }, open: "input" };
  }
  return r;
}

/** Buttons. Returns the new draft; the caller re-renders. */
export function reviewAction(r: Review, act: string, el: HTMLElement, ask: (msg: string) => boolean): Review {
  const doc = r.doc; if (!doc) return r; const i = idx(el);
  switch (act) {
    case "rv-up": return edited(r, moveStep(doc, i, -1));
    case "rv-down": return edited(r, moveStep(doc, i, 1));
    case "rv-del-step": {
      const out = removeStep(doc, i);
      const msg = `Delete this step?${out.removedChecks ? ` ${out.removedChecks} check${out.removedChecks > 1 ? "s" : ""} that run after it will be deleted too.` : ""}`;
      return ask(msg) ? edited(r, out.doc) : r;
    }
    case "rv-del-check": return edited(r, removeCheck(doc, i));
    case "rv-del-param": return edited(r, removeParam(doc, i));
    case "rv-add-step": {
      const f = r.form;
      const missing = f.kind === "click" ? !f.name : f.kind === "type" ? !f.name || !f.value : f.kind === "press" ? !f.value : false;
      if (missing) return { ...r, msg: f.kind === "press" ? "Enter the key to press." : f.kind === "type" ? "Enter the element's label and the text to type." : "Enter the element's label.", open: "step" };
      return { ...edited(r, addStep(doc, { kind: f.kind, description: f.desc, role: f.role, name: f.name, value: f.value, url: f.url || undefined })), form: { ...r.form, name: "", value: "", desc: "" }, open: "step" };
    }
    case "rv-add-check": {
      const c = r.cform; const after = anchorAfter(doc.body, c.after);
      if (!c.text || !after) return { ...r, msg: "Enter what the check looks for.", open: "check" };
      return { ...edited(r, addCheck(doc, { after, kind: c.kind, text: c.text, role: c.role, description: c.desc })), cform: { ...r.cform, text: "", desc: "" }, open: "check" };
    }
    case "rv-add-input": {
      const out = addParam(doc, { name: r.pform.name, type: r.pform.type, label: r.pform.label });
      return "error" in out ? { ...r, msg: out.error, open: "input" } : { ...edited(r, out.doc), pform: { name: "", type: "string", label: "" }, open: "input" };
    }
    case "rv-add-site": {
      const p = parseOrigin(r.site, doc.body.allowedOrigins); if ("error" in p) return { ...r, msg: p.error };
      if (!ask(`Allow this skill to open pages on ${p.origin}? Runs will be able to go there.`)) return r;
      return { ...edited(r, { ...doc, body: { ...doc.body, allowedOrigins: [...doc.body.allowedOrigins, p.origin] } }), site: "" };
    }
    case "rv-apply-text": {
      const p = parseSkill(r.text ?? ""); if (!p.ok) return { ...r, msg: "The text isn't valid: " + p.issues.slice(0, 2).map(i => `${i.path}: ${i.message}`).join("; "), open: "adv" };
      return { ...edited(r, { frontmatter: p.skill.frontmatter, instructions: p.skill.instructions, body: p.skill.body }), text: undefined, open: "adv" };
    }
    case "rv-revert-text": return { ...r, text: undefined, msg: undefined, open: "adv" };
    case "rv-rm-site": {
      const o = el.dataset.o ?? ""; if (!canRemoveOrigin(doc.body, o).ok) return r;
      return edited(r, { ...doc, body: { ...doc.body, allowedOrigins: doc.body.allowedOrigins.filter(x => x !== o) } });
    }
  }
  return r;
}
