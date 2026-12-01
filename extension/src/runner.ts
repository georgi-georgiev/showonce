import { parseSkill, renderTemplate, riskOf, serializeSkill, type SkillBody, type Step, type Target } from "@showonce/skill";
import { api } from "./api";
import * as input from "./input";
import type { Cand, Choice, HudInfo, LogEntry, Resolved, RunState } from "./messages";

type Pause = { pause: string; choice?: { info: Choice; overrides: Target[]; marks: Cand[] } };
type Decision = "retry" | "redo" | "abort" | `use:${number}`;
const isPause = (e: unknown): e is Pause => typeof e === "object" && !!e && "pause" in e;

let cancelled = false;
let claimed = false;                                   // set synchronously when a run starts, cleared when it finishes: one run at a time
let dispatched = false;                                // true once the current step has sent input to the page (Retry must not repeat it silently)
let state: RunState = { status: "idle", total: 0, log: [] };
let confirmWaiter: ((ok: boolean) => void) | null = null;
let decisionWaiter: ((d: Decision) => void) | null = null;
let keepalive: ReturnType<typeof setInterval> | null = null;
// Targets the user picked during this run (closest match / one of several), by step id. They apply for the rest of the run and are offered back as a new version.
const targetOverrides = new Map<string, Target>();
let pendingChoice: NonNullable<Pause["choice"]> | null = null;
let runMarkdown = ""; let runSkillId = ""; let runVersion: number | undefined;
let runTab = -1; let watch = true; let hud: HudInfo | null = null;
const DWELL_MS = 700;                                    // watch mode: how long the indicator shows an action before it is performed

input.setCancelCheck(() => cancelled);
input.setDetachHandler(reason => { if (state.status === "running" || state.status === "awaiting_confirmation") { cancelled = true; state.message = `Debugger detached (${reason}). The action in flight may or may not have taken effect.`; state.status = "interrupted"; publish(); } });

export const getState = () => state;
export const getHud = (tabId?: number) => (tabId === runTab ? hud : null);   // only the run's own tab shows the indicator
/** Show (or clear) the on-page indicator. Best effort: a page that cannot show it never fails the run. */
async function showHud(info: HudInfo | null) {
  hud = info;
  if (runTab >= 0) await chrome.tabs.sendMessage(runTab, { t: "hud", show: info }).catch(() => {});
}
/** Announce the action about to happen, then (in watch mode) hold so a person can read it. Stop cancels the hold. */
async function announce(entry: LogEntry, rect?: HudInfo["rect"]) {
  await showHud({ text: entry.description, step: entry.index + 1, total: state.total, rect, tone: "run" });
  if (watch) await sleep(DWELL_MS);
}
function publish() { chrome.storage.session.set({ run: state }); chrome.runtime.sendMessage({ t: "run:update", run: state }).catch(() => {}); }

export async function stopRun() {
  cancelled = true;                                      // also covers a run that has claimed the runner but has not begun yet: startRun checks this after every await                                      // checked immediately before every dispatch
  confirmWaiter?.(false); decisionWaiter?.("abort");     // cancel pending waits
  await input.detach();
  void showHud(null);                                      // take the indicator off the page right away
  if (state.status === "running" || state.status === "awaiting_confirmation" || state.status === "paused") {
    state.status = "stopped"; state.message = "Stopped by user. An action already dispatched may have taken effect."; publish();
  }
}
/** Write the elements the person picked during the last run into the skill as a NEW version (the old one is never edited). */
export async function saveRepairs(): Promise<{ ok: boolean; error?: string; number?: number }> {
  const repairs = state.repairs; if (!repairs?.length || !runMarkdown || !runSkillId) return { ok: false, error: "Nothing to save" };
  const parsed = parseSkill(runMarkdown); if (!parsed.ok) return { ok: false, error: "Skill invalid" };
  const skill = parsed.skill;
  for (const r of repairs) { const st = skill.body.steps.find(x => x.id === r.stepId); const t = targetOverrides.get(r.stepId); if (st && t) st.target = t; }
  const note = `Updated ${repairs.length} target${repairs.length > 1 ? "s" : ""} after a run: ${repairs.map(r => `${r.was} -> ${r.now}`).join("; ")}`.slice(0, 300);
  try {
    const out = await (await api()).skills.saveVersion({ skillId: runSkillId, markdown: serializeSkill(skill), note, baseVersion: runVersion });
    state.repairs = undefined; targetOverrides.clear(); publish(); return { ok: true, number: out.number };
  } catch (e) {
    if ((e as { code?: string }).code === "CONFLICT") return { ok: false, error: "The skill was changed after this run started, so the repairs were not saved over it. Open the skill on the website, check the newer version, and pick the elements again if they are still needed." };
    return { ok: false, error: String(e instanceof Error ? e.message : e) };
  }
}
export function dismissRepairs() { state.repairs = undefined; publish(); }
export function answerConfirm(ok: boolean) { confirmWaiter?.(ok); }
export function answerDecision(d: Decision) { decisionWaiter?.(d); }

const sleep = async (ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { if (cancelled) throw new input.Cancelled(); await new Promise(r => setTimeout(r, Math.min(100, end - Date.now()))); } };

async function toTab<T>(tabId: number, msg: object, timeoutMs = 10000): Promise<T> {
  const end = Date.now() + timeoutMs; let last: unknown;
  while (Date.now() < end) {
    if (cancelled) throw new input.Cancelled();
    try { return (await chrome.tabs.sendMessage(tabId, msg)) as T; } catch (e) { last = e; await sleep(250); }   // content script not ready (navigating)
  }
  throw { pause: `Page not responding: ${String(last)}` } satisfies Pause;
}
async function settle(tabId: number) {
  await sleep(300);
  const end = Date.now() + 15000;
  while (Date.now() < end) { const t = await chrome.tabs.get(tabId); if (t.status === "complete") break; await sleep(200); }
  await toTab(tabId, { t: "ping" });
}
async function assertOrigin(tabId: number, body: SkillBody) {
  const t = await chrome.tabs.get(tabId);
  let origin = ""; try { origin = new URL(t.url ?? "").origin; } catch {}
  if (!body.allowedOrigins.some(o => new URL(o).origin === origin)) throw { pause: `Tab is on ${origin || "an unknown page"}, outside this skill's allowed origins.` } satisfies Pause;
}

const targetText = (t?: Target) => t ? `${t.role ?? "element"}${t.name ? ` “${t.name}”` : t.text ? ` “${t.text}”` : ""}${t.nth != null ? ` #${t.nth + 1}` : ""}` : "element";

async function resolveTarget(tabId: number, step: Step, params: Record<string, string>) {
  const target = targetOverrides.get(step.id) ?? step.target;
  const end = Date.now() + 6000; let r: Resolved | undefined;
  while (Date.now() < end) {
    r = await toTab<Resolved>(tabId, { t: "resolve", target, params });
    if (r.ok) return r;
    if (r.reason === "ambiguous") break;                  // never guess between candidates
    await sleep(300);                                     // slow updates: not_found / obscured may clear
  }
  const pause: Pause = { pause: r && !r.ok ? `${r.reason}: ${r.detail}` : "unresolved" };
  // Offer a way out, but never take it unasked: the person picks, or retries/aborts.
  if (r && !r.ok && r.cands?.length && target) {
    const near = r.reason === "not_found";
    pause.choice = {
      info: { kind: near ? "near" : "ambiguous", prompt: near ? `Couldn't find the ${targetText(target)}. Closest on this page:` : `More than one match for the ${targetText(target)}. Which one?`, options: r.cands.map(c => ({ label: c.label, hint: c.hint })) },
      overrides: r.cands.map((c, i) => near ? { ...target, name: c.label, aka: undefined, nth: undefined } : { ...target, nth: i }),
      marks: r.cands,
    };
  }
  throw pause;
}

/** Find the target, show it, and (in watch mode) hold. The page can move while a person reads the banner, so the position is re-resolved before any input is sent. */
async function resolveShown(tabId: number, step: Step, params: Record<string, string>, entry: LogEntry) {
  let r = await resolveTarget(tabId, step, params) as Extract<Resolved, { ok: true }>;
  await announce(entry, r.rect);
  if (watch) { r = await resolveTarget(tabId, step, params) as Extract<Resolved, { ok: true }>; await showHud({ text: entry.description, step: entry.index + 1, total: state.total, rect: r.rect, tone: "run" }); }
  return r;
}

async function confirm(entry: LogEntry, risk: string, label?: string): Promise<boolean> {
  state.status = "awaiting_confirmation"; state.pending = { description: entry.description, risk, label }; entry.status = "awaiting_confirmation"; publish();
  await showHud({ text: `Waiting for your confirmation in the side panel: ${entry.description}`, step: entry.index + 1, total: state.total, tone: "wait" });
  const ok = await new Promise<boolean>(res => { confirmWaiter = res; if (cancelled) res(false); });   // Stop may have run while the indicator was being shown
  confirmWaiter = null; state.pending = undefined;
  if (cancelled) throw new input.Cancelled();
  state.status = "running"; return ok;
}

/** The approval is for what was shown. After the person says yes, look again: if the page now offers something else there, nothing is clicked. */
async function sameAfterApproval(tabId: number, step: Step, params: Record<string, string>, shown: Extract<Resolved, { ok: true }>) {
  const now = await resolveTarget(tabId, step, params) as Extract<Resolved, { ok: true }>;
  if (now.label !== shown.label) throw { pause: `The page changed while waiting for your answer: “${shown.label}” is now “${now.label}”. Nothing was done. Retry to review it again.` } satisfies Pause;
  return now;
}

/** Ask before an action with risk. The run only goes on if the person says yes; a no is recorded as a decline. */
async function approve(entry: LogEntry, risk: string, label?: string) {
  if (risk === "none") return;
  if (!(await confirm(entry, risk, label))) { entry.status = "declined"; throw { pause: `Declined: ${risk} action${label ? ` "${label}"` : ""}` } satisfies Pause; }
}
const riskFor = (step: Step, label?: string) => (step.risk !== "none" ? step.risk : riskOf({ name: label }));

async function execute(tabId: number, step: Step, body: SkillBody, params: Record<string, string>, entry: LogEntry) {
  const R = (s?: string) => (s === undefined ? s : renderTemplate(s, params));
  if (step.action !== "navigate") await assertOrigin(tabId, body);
  switch (step.action) {
    case "navigate": {
      const url = R(step.url)!;
      if (!body.allowedOrigins.some(o => new URL(o).origin === new URL(url).origin)) throw { pause: `Navigation to ${url} is outside allowed origins` } satisfies Pause;
      await announce(entry);
      await approve(entry, step.risk, url);
      dispatched = true; await chrome.tabs.update(tabId, { url }); await settle(tabId); entry.detail = `opened ${url}`; return;
    }
    case "click": {
      let r = await resolveShown(tabId, step, params, entry);
      // Risk is enforced HERE for every skill (including shared ones): the skill's own label OR the live button text can trigger a gate.
      const risk = riskFor(step, r.label);
      if (risk !== "none") {
        await approve(entry, risk, r.label);
        r = await sameAfterApproval(tabId, step, params, r);
      }
      if (cancelled) throw new input.Cancelled();
      dispatched = true; await input.click(tabId, r.x, r.y); entry.detail = `clicked "${r.label}" at (${r.x},${r.y}) with trusted input`;
      await settle(tabId); return;
    }
    case "type": {
      const value = R(step.value)!;
      if (step.target) {
        let r = await resolveShown(tabId, step, params, entry);
        const risk = riskFor(step, r.label);
        if (risk !== "none") { await approve(entry, risk, r.label); r = await sameAfterApproval(tabId, step, params, r); }
        if (cancelled) throw new input.Cancelled();
        dispatched = true; await input.click(tabId, r.x, r.y); await input.selectAll(tabId); entry.detail = `typed into "${r.label}"`;
      } else { await announce(entry); await approve(entry, step.risk); dispatched = true; }
      await input.insertText(tabId, value); await sleep(200); return;
    }
    case "select": {
      await announce(entry);
      await approve(entry, step.risk, targetText(step.target));
      dispatched = true;
      const res = await toTab<{ ok: boolean; detail: string }>(tabId, { t: "selectOption", target: step.target, value: R(step.value)!, params });
      if (!res.ok) throw { pause: res.detail } satisfies Pause; entry.detail = res.detail; await sleep(300); return;
    }
    case "press": {
      await announce(entry);
      const key = R(step.value) ?? "Enter";
      // Enter can submit the focused field's form: gate on the button it would press, exactly as a click on that button would be.
      const label = /^(enter|numpadenter)$/i.test(key) ? (await toTab<{ label?: string }>(tabId, { t: "enterlabel" })).label : undefined;
      await approve(entry, riskFor(step, label), label);
      if (cancelled) throw new input.Cancelled();
      dispatched = true; await input.key(tabId, key); entry.detail = `pressed ${key}`; await settle(tabId); return;
    }
    case "wait": await announce(entry); await approve(entry, step.risk); await sleep(Math.min(30000, Number(R(step.value)) || 1000)); return;
    case "scroll": await announce(entry); await toTab(tabId, { t: "scroll", dy: Number(R(step.value)) || 600 }); return;
  }
}

/** What a checkpoint expects, in words, with {{inputs}} filled. Shown next to what the page actually had. */
function expectText(a: SkillBody["checkpoints"][number]["assert"], params: Record<string, string>): string {
  const fill = (x: string) => x.replace(/\{\{(\w+)\}\}/g, (_, k) => params[k] ?? "");
  if (a.kind === "url_matches") return `the address to contain “${fill(a.pattern)}”`;
  if (a.kind === "text_visible") return `the page to show “${fill(a.text)}”`;
  const t = a.target; return `a ${t.role ?? "element"}${t.name || t.text ? ` “${fill(t.name ?? t.text ?? "")}”` : ""} on the page`;
}

async function runCheckpoints(tabId: number, body: SkillBody, step: Step, params: Record<string, string>, entry: LogEntry) {
  for (const c of body.checkpoints.filter(c => c.after === step.id)) {
    const end = Date.now() + c.timeoutMs; let res = { ok: false, observed: "" };
    while (Date.now() < end) { res = await toTab(tabId, { t: "check", assert: c.assert, params }); if (res.ok) break; await sleep(300); }
    const expected = expectText(c.assert, params);
    (entry.checkpoints ??= []).push({ id: c.id, description: c.description, passed: res.ok, observed: res.observed, expected });
    if (!res.ok) throw { pause: `Checkpoint failed: ${c.description} [expected ${expected}] (observed ${res.observed})` } satisfies Pause;
  }
}

export type RunSource = { versionId: string } | { markdown: string };

/** Starts a run. `{markdown}` is a dry run of an unsaved draft: nothing is written to the run history. */
export async function startRun(src: RunSource, values: Record<string, string>): Promise<{ ok: boolean; error?: string }> {
  if (claimed || state.status === "running" || state.status === "awaiting_confirmation" || state.status === "paused") return { ok: false, error: "A run is already active" };
  claimed = true; cancelled = false; dispatched = false;       // claimed before the first await: a second start cannot pass the guard, and a Stop from here on is seen
  const stopped = () => { claimed = false; return { ok: false, error: "Stopped before the run began" }; };
  try {
    let client = await api();
    const dry = "markdown" in src;
    const v = dry ? { markdown: src.markdown, skillId: "" } : await client.skills.getVersion({ versionId: src.versionId });
    if (cancelled) return stopped();
    const parsed = parseSkill(v.markdown);                                   // never trust stored JSON: re-validate before running
    if (!parsed.ok) { claimed = false; return { ok: false, error: "Skill invalid: " + parsed.issues.map(i => i.message).join("; ") }; }
    const body = parsed.skill.body;
    const missing = body.params.filter(p => p.required && p.type !== "boolean" && !values[p.name]?.trim()).map(p => p.name);   // an unticked boolean is simply false
    if (missing.length) { claimed = false; return { ok: false, error: `Missing: ${missing.join(", ")}` }; }
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id) { claimed = false; return { ok: false, error: "No active tab" }; }
    if (cancelled) return stopped();

    runTab = tab.id; hud = null;
    targetOverrides.clear(); pendingChoice = null; runMarkdown = v.markdown; runSkillId = v.skillId; runVersion = (v as { number?: number }).number;
    watch = (await chrome.storage.local.get("watch")).watch !== false;     // default on; the panel has a "Run fast" switch
    if (cancelled) { runTab = -1; return stopped(); }
    const run = dry ? { id: "" } : await client.runs.start({ versionId: (src as { versionId: string }).versionId, inputs: values });
    if (cancelled) { runTab = -1; if (run.id) await client.runs.finish({ runId: run.id, status: "stopped" }).catch(() => {}); return stopped(); }
    state = { status: "running", skill: parsed.skill.frontmatter.name, runId: run.id || undefined, total: body.steps.length, log: [], dry: dry || undefined }; publish();
    if (dry) client = { runs: { logStep: async () => {}, finish: async () => {} } } as unknown as typeof client;
    keepalive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);   // keep the MV3 worker alive mid-run
    void loop(tab.id, body, values, run.id, client);
    return { ok: true };
  } catch (e) { claimed = false; runTab = -1; return { ok: false, error: String(e instanceof Error ? e.message : e) }; }
}

async function loop(tabId: number, body: SkillBody, params: Record<string, string>, runId: string, client: Awaited<ReturnType<typeof api>>) {
  const logStep = (e: LogEntry) => client.runs.logStep({ runId, index: e.index, stepId: e.stepId, action: e.stepId, status: (e.status === "paused" || e.status === "running" ? "failed" : e.status) as "ok", detail: e.detail, checkpoint: e.checkpoints }).catch(() => {});
  let final: "succeeded" | "failed" | "stopped" | "interrupted" | "paused" = "succeeded";
  try {
    for (let i = 0; i < body.steps.length; i++) {
      const step = body.steps[i];
      const entry: LogEntry = { index: i, stepId: step.id, description: renderTemplate(step.description, params), status: "running" };
      state.log.push(entry); publish();
      if (step.when && !/^(true|yes|y|1|on)$/i.test((params[step.when] ?? "").trim())) { entry.status = "skipped"; entry.detail = `Skipped: ${step.when} is off`; publish(); await logStep(entry); continue; }
      dispatched = false;
      for (;;) {
        if (cancelled) throw new input.Cancelled();
        try {
          entry.status = "running"; entry.checkpoints = undefined; state.status = "running"; state.message = undefined; state.acted = undefined; publish();
          if (!dispatched) await execute(tabId, step, body, params, entry);       // an action already sent to the page is never repeated by Retry: only its checks run again
          await runCheckpoints(tabId, body, step, params, entry);
          entry.status = "ok"; publish(); break;
        } catch (e) {
          if (!isPause(e)) throw e;
          // A failure on a sign-in page is almost always "not signed in (any more)": say so, and do not offer to click something else there.
          if (!/^login_required/.test(e.pause) && !cancelled) {
            const w = await toTab<{ wall: { host: string } | null }>(tabId, { t: "loginwall" }).catch(() => null);
            if (w?.wall) { e.pause = `login_required: ${w.wall.host} is asking you to sign in.`; e.choice = undefined; }
          }
          // An optional click whose target simply is not on this page layout (e.g. a collapsed-header search button) is skipped, not paused.
          // Only not_found qualifies: ambiguous / obscured / declined / navigation problems still stop and ask.
          if (step.optional && step.action === "click" && e.pause.startsWith("not_found")) { entry.status = "skipped"; entry.detail = "Skipped: not on this page layout"; publish(); break; }
          entry.status = entry.status === "declined" ? "declined" : "paused"; entry.detail = e.pause; state.status = "paused"; state.message = e.pause; state.acted = dispatched || undefined; publish();
          pendingChoice = e.choice ?? null; state.choice = e.choice?.info; publish();
          await showHud(e.choice
            ? { text: "Paused: choose an option in the side panel.", step: i + 1, total: body.steps.length, tone: "wait", marks: e.choice.marks.filter(m => m.rect.y >= 0 && m.rect.y < 4000).map((m, k) => ({ n: k + 1, rect: m.rect })) }
            : { text: "Paused. Choose Retry or Abort in the side panel.", step: i + 1, total: body.steps.length, tone: "wait" });
          if (entry.status === "declined") { final = "paused"; await logStep(entry); return finish(final, runId, client); }
          const d = await new Promise<Decision>(res => { decisionWaiter = res; if (cancelled) res("abort"); });   // visible pause; user decides (Stop may already have run)
          decisionWaiter = null;
          if (d === "redo") { dispatched = false; continue; }                  // the person explicitly chose to perform the action again
          const picked = d.startsWith("use:") && pendingChoice ? pendingChoice.overrides[Number(d.slice(4))] : undefined;
          pendingChoice = null; state.choice = undefined;
          if (picked) {                                           // the person chose: run this step against that element from now on, and remember it as a repair
            const was = targetText(step.target), now = targetText(picked);
            targetOverrides.set(step.id, picked);
            if (!state.dry) state.repairs = [...(state.repairs ?? []).filter(x => x.stepId !== step.id), { stepId: step.id, description: entry.description, was, now }]; publish();
            continue;
          }
          if (d === "abort" || cancelled) { final = cancelled ? "stopped" : "paused"; await logStep(entry); return finish(final, runId, client); }   // Stop pressed during a pause is a stop; Abort is "paused here"
        }
      }
      await logStep(entry);
    }
  } catch (e) {
    final = e instanceof input.Cancelled ? (state.status === "interrupted" ? "interrupted" : "stopped") : "failed";
    if (final === "failed") { state.message = String(e instanceof Error ? e.message : JSON.stringify(e)); }
    const last = state.log[state.log.length - 1]; if (last && last.status === "running") { last.status = "failed"; last.detail = state.message ?? "stopped"; await logStep(last); }
  }
  await finish(final, runId, client);
}

async function finish(final: "succeeded" | "failed" | "stopped" | "interrupted" | "paused", runId: string, client: Awaited<ReturnType<typeof api>>) {
  if (keepalive) clearInterval(keepalive); keepalive = null;
  claimed = false;
  await showHud(null); runTab = -1;
  await input.detach();
  if (state.status !== "stopped" && state.status !== "interrupted") state.status = final === "paused" ? "failed" : final === "succeeded" ? "succeeded" : final === "failed" ? "failed" : state.status;
  publish();
  await client.runs.finish({ runId, status: final }).catch(() => {});
}
