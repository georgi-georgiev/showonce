// Content script: recorder + target resolver. No secrets: password/payment/autocomplete=cc-* fields are skipped.
import type { ToContent, Resolved, RecordedEvent, HudInfo, Cand } from "./messages";
import type { Target } from "@showonce/skill";
import { closestComposed, composedTarget, containsComposed, deepElementFromPoint, deepQueryAll, deepText } from "./dom";

const SENSITIVE_AC = /^(cc-|current-password|new-password|one-time-code)/;
function isSensitive(el: Element): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return false;
  const type = (el as HTMLInputElement).type;
  if (type === "password") return true;
  if (SENSITIVE_AC.test(el.getAttribute("autocomplete") ?? "")) return true;
  const hint = `${el.getAttribute("name") ?? ""} ${el.id}`.toLowerCase();
  return /pass|pwd|secret|token|card|cvv|cvc|iban|ssn/.test(hint);
}

function roleOf(el: Element): string {
  const r = el.getAttribute("role"); if (r) return r;
  const t = el.tagName.toLowerCase();
  if (t === "a" && el.hasAttribute("href")) return "link";
  if (t === "button") return "button";
  if (t === "select") return "combobox";
  if (t === "textarea") return "textbox";
  if (t === "input") { const ty = (el as HTMLInputElement).type; return ty === "search" ? "searchbox" : ty === "checkbox" ? "checkbox" : ty === "radio" ? "radio" : ty === "submit" || ty === "button" ? "button" : "textbox"; }
  return t;
}
function nameOf(el: Element): string {
  const aria = el.getAttribute("aria-label"); if (aria) return aria.trim();
  const lb = el.getAttribute("aria-labelledby");
  if (lb) { const s = lb.split(/\s+/).map(i => document.getElementById(i)?.textContent ?? "").join(" ").trim(); if (s) return s; }
  if ((el as HTMLInputElement).labels?.[0]) return (el as HTMLInputElement).labels![0].textContent!.trim();
  const text = (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  const editable = EDITABLE.test(el.tagName) || (el as HTMLElement).isContentEditable || /^(textbox|searchbox|combobox)$/.test(el.getAttribute("role") ?? "");
  if (!editable && text) return text;                                 // links and buttons are named by their content; a tooltip (title) is only a last resort
  const ph = el.getAttribute("placeholder") ?? el.getAttribute("title"); if (ph) return ph.trim();
  return text;
}
function sectionOf(el: Element): string | undefined {
  const c = closestComposed(el, "[role=region],[role=main],[role=navigation],section,nav,aside,form,[aria-label]");
  if (!c || c === el) return undefined;
  const h = c.querySelector("h1,h2,h3,legend");
  return (c.getAttribute("aria-label") ?? h?.textContent ?? "").trim().slice(0, 60) || undefined;
}
/** Path of a link target, first segment only (the schema stores a prefix, never an id or query). */
function pathOf(el: Element): string | undefined {
  const a = el instanceof HTMLAnchorElement ? el : el.closest("a");
  if (!a?.getAttribute("href")) return undefined;
  try { return new URL(a.href).pathname; } catch { return undefined; }
}
function hrefOf(el: Element): string | undefined { return pathOf(el); }
const EDITABLE = /^(input|textarea|select)$/i;
/** Other names the element presents (aria-label, title, placeholder, visible text). Never the value of a field, and no text from editable elements. */
function akaOf(el: Element): string[] {
  const editable = EDITABLE.test(el.tagName) || (el as HTMLElement).isContentEditable || /^(textbox|searchbox|combobox)$/.test(el.getAttribute("role") ?? "");
  const own = nameOf(el);
  const c = [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("placeholder"), (el as HTMLInputElement).labels?.[0]?.textContent, editable ? "" : (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40)];
  return [...new Set(c.map(x => (x ?? "").trim()).filter(x => x && x !== own))].slice(0, 4);
}
function describe(el: Element) {
  return { role: roleOf(el), name: nameOf(el), aka: akaOf(el), section: sectionOf(el), testId: el.getAttribute("data-testid") ?? undefined, href: hrefOf(el), tag: el.tagName.toLowerCase() };
}

// ---------- recording ----------
let recording = false;
const emit = (ev: Omit<RecordedEvent, "url" | "ts">) =>
  chrome.runtime.sendMessage({ t: "event", ev: { ...ev, url: location.href, ts: Date.now() } satisfies RecordedEvent });

// The field most recently typed in. Flushed (with its *current* full value) before a click or Enter is recorded, so a site that
// moves focus or re-renders on submit (GitHub's search, autocomplete) cannot leave only an earlier prefix in the recording.
let lastEdited: Element | null = null;
const flushLast = () => { const el = lastEdited; lastEdited = null; if (el?.isConnected) commit(el as HTMLInputElement); };
document.addEventListener("input", e => { if (!recording) return; const el = composedTarget(e); if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) lastEdited = el; }, true);
document.addEventListener("click", e => {
  if (!recording || !e.isTrusted) return;
  flushLast();
  const raw = composedTarget(e); if (!raw) return;                    // composedPath()[0]: sees through open shadow roots
  const el = closestComposed(raw, "a,button,input,select,[role],summary,label") ?? raw;
  if (isSensitive(el)) return;
  emit({ kind: "click", ...describe(el) });
}, true);
const committed = new WeakMap<Element, string>();
function commit(el: HTMLInputElement) {
  if (isSensitive(el) || committed.get(el) === el.value) return;
  committed.set(el, el.value);
  emit({ kind: el.tagName === "SELECT" ? "select" : "input", ...describe(el), value: el.value });   // committed value, never keystrokes
}
document.addEventListener("change", e => { if (recording) commit(e.target as HTMLInputElement); }, true);
// `change` does not cross shadow boundaries, but `input` and `focusout` are composed: for fields inside a shadow root,
// remember they were edited and commit the final value on blur (or Enter / select). Still the committed value, never keystrokes.
const dirty = new WeakSet<Element>();
document.addEventListener("input", e => {
  if (!recording) return;
  const el = composedTarget(e);
  if (!el || el.getRootNode() === document) return;                  // light DOM keeps using `change`
  if (el instanceof HTMLSelectElement) commit(el as unknown as HTMLInputElement); else dirty.add(el);
}, true);
document.addEventListener("focusout", e => {
  if (!recording) return;
  const el = composedTarget(e);
  if (el instanceof HTMLInputElement && dirty.delete(el)) commit(el);
}, true);
document.addEventListener("keydown", e => {
  if (!recording || e.key !== "Enter" || isSensitive((composedTarget(e) ?? e.target) as Element)) return;                   // only Enter; no raw keylogging
  const el = (composedTarget(e) ?? e.target) as HTMLInputElement;
  if (el === document.body || el === document.documentElement) { flushLast(); return; }   // nothing focused: no element to replay Enter on, and its "name" would be page text
  flushLast();
  if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") commit(el);                               // Enter fires before `change`: flush first to keep order
  emit({ kind: "key", ...describe(el), value: "Enter" });
}, true);

/** The page's main heading (first visible h1), used only to suggest a "page shows" check after a navigation. Never form values. */
function pageHeading(): string | undefined {
  for (const h of Array.from(document.querySelectorAll("h1"))) {
    const r = h.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const t = (h.textContent ?? "").replace(/\s+/g, " ").trim();
    if (t) return t.slice(0, 80);
  }
  return undefined;
}

/** Does this page look like a sign-in wall? Used only after a step failed, to say "sign in first" instead of a confusing not-found.
 *  A visible password field is the strong signal; a sign-in-looking address with any visible text field is the weaker one. Reads no values. */
function loginWall(): { host: string } | null {
  const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const walk = (root: Document | ShadowRoot | Element, out: HTMLInputElement[]) => {
    root.querySelectorAll("input").forEach(i => out.push(i as HTMLInputElement));
    root.querySelectorAll("*").forEach(n => { if ((n as Element).shadowRoot) walk((n as Element).shadowRoot!, out); });
  };
  const inputs: HTMLInputElement[] = []; walk(document, inputs);
  const shown = inputs.filter(visible);
  const pw = shown.some(i => i.type === "password");
  const addr = /\/(log-?in|sign-?in|signin|sso|auth|session\/new|accounts?\/login)(\/|$|\?)/i.test(location.pathname + location.search);
  return pw || (addr && shown.some(i => ["text", "email", "tel", ""].includes(i.type))) ? { host: location.host } : null;
}

// ---------- resolving ----------
/** Text-entry roles are interchangeable on real <input>/<textarea>: sites such as Wikipedia flip role searchbox <-> combobox when the field gets focus,
 *  so a step recorded after focus must still find the field before focus. The accessible name must still match; nothing else is loosened. */
const TEXT_ROLES = new Set(["textbox", "searchbox", "combobox"]);
function roleMatches(el: Element, want: string): boolean {
  const r = roleOf(el);
  return r === want || (TEXT_ROLES.has(want) && TEXT_ROLES.has(r) && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement));
}
const labelsOf = (el: Element) => [nameOf(el), el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("placeholder"), (el as HTMLInputElement).labels?.[0]?.textContent, EDITABLE.test(el.tagName) ? "" : el.textContent].map(x => (x ?? "").toLowerCase());
/** Elements matching a target. `names` are the accepted names (the main one, or, as a fallback, its recorded alternates). */
function matchBy(t: Target, params: Record<string, string>, names: string[] | undefined): Element[] {
  const fill = (s?: string) => s?.replace(/\{\{(\w+)\}\}/g, (_, k) => params[k] ?? "");
  const text = fill(t.text)?.toLowerCase();
  const out: Element[] = [];
  const sel = t.testId ? `[data-testid="${CSS.escape(t.testId)}"]` : t.css ?? "a,button,input,select,textarea,summary,[role],[tabindex]";
  for (const el of deepQueryAll(sel)) {                                // includes open shadow roots
    if (t.role && !roleMatches(el, t.role)) continue;
    if (names && !names.some(n => labelsOf(el).some(l => l.includes(n)))) continue;
    if (text && !(el.textContent ?? "").toLowerCase().includes(text)) continue;
    if (t.section && !(sectionOf(el) ?? "").toLowerCase().includes(t.section.toLowerCase())) continue;
    if (t.href && !(pathOf(el) ?? "").startsWith(t.href)) continue;
    out.push(el);
  }
  return out;
}
function matches(t: Target, params: Record<string, string>) {
  const fill = (s?: string) => s?.replace(/\{\{(\w+)\}\}/g, (_, k) => params[k] ?? "");
  const name = fill(t.name)?.toLowerCase();
  // Primary name first, exactly as before: its own name (nameOf) must contain it. Only when nothing matches are the recorded alternates tried.
  const primary = (() => { const out = matchBy({ ...t, name: undefined }, params, undefined); return name ? out.filter(el => nameOf(el).toLowerCase().includes(name)) : out; })();
  if (primary.length || !name) return primary;
  // Then the recorded alternates, and the name itself against every label the element carries (visible text, aria-label, title, placeholder):
  // skills recorded before a name rule changed, or written by a model from the visible text, still find the same element.
  const alts = [...(t.aka ?? []).map(a => fill(a)!.toLowerCase()), name].filter(Boolean);
  return matchBy({ ...t, name: undefined }, params, alts);
}

const rectOf = (el: Element) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
const asCand = (el: Element): Cand => ({ label: nameOf(el) || el.tagName.toLowerCase(), hint: pathOf(el) ?? sectionOf(el), rect: rectOf(el) });
const words = (x: string) => new Set(x.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1));
/** 0..1 similarity between two labels: shared words, plus a bonus when one contains the other. */
function similar(a: string, b: string): number {
  const A = words(a), B = words(b); if (!A.size || !B.size) return 0;
  const shared = [...A].filter(w => B.has(w)).length;
  const base = shared / (A.size + B.size - shared);
  const sub = a.toLowerCase().includes(b.toLowerCase()) || b.toLowerCase().includes(a.toLowerCase());
  return Math.min(1, base + (sub ? 0.3 : 0));
}
/** Nothing matched: the visible elements of the same kind (and section, when the skill names one) whose names resemble the recorded one, best first. Suggestions only: the runner never clicks one without being told to. */
function nearby(t: Target, params: Record<string, string>): Cand[] {
  if (!t.role && !t.name) return [];
  const fill = (s?: string) => s?.replace(/\{\{(\w+)\}\}/g, (_, k) => params[k] ?? "") ?? "";
  const wanted = [fill(t.name), ...(t.aka ?? []).map(fill)].filter(Boolean);
  const pool = matchBy({ ...t, name: undefined, text: undefined, href: undefined, testId: undefined, css: undefined }, params, undefined)
    .filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  const scored = pool.map(el => ({ el, score: Math.max(0, ...wanted.map(w => similar(nameOf(el), w))) })).filter(x => x.score >= 0.3).sort((a, b) => b.score - a.score);
  if (scored.length) return scored.slice(0, 3).map(x => asCand(x.el));
  return t.section && pool.length === 1 ? [asCand(pool[0])] : [];   // the only element of its kind in the named section
}

function resolve(t: Target, params: Record<string, string>): Resolved {
  const cands = matches(t, params).filter(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
  // Show the target with this run's values filled in ("Klingon"), not the raw {{language}} template.
  const shown = JSON.stringify(t).replace(/\{\{(\w+)\}\}/g, (m, k: string) => (params[k] ?? m).replace(/["\\]/g, "\\$&"));
  if (!cands.length) return { t: "resolved", ok: false, reason: "not_found", detail: shown, cands: nearby(t, params) };
  if (cands.length > 1 && t.nth == null) return { t: "resolved", ok: false, reason: "ambiguous", detail: `${cands.length} matches for ${shown}`, cands: cands.slice(0, 8).map(asCand) };
  const el = cands[t.nth ?? 0];
  if (!el) return { t: "resolved", ok: false, reason: "not_found", detail: `match #${(t.nth ?? 0) + 1} was recorded, but only ${cands.length} now: ${shown}`, cands: cands.slice(0, 8).map(asCand) };
  el.scrollIntoView({ block: "center", inline: "center" });
  const r = el.getBoundingClientRect();
  const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
  const host = document.getElementById(HUD_ID); if (host) host.style.display = "none";   // our own indicator must never count as "covering" the target
  let hit: Element | null; try { hit = deepElementFromPoint(x, y); } finally { if (host) host.style.display = ""; }   // fresh hit-test after scroll, drilling into shadow roots
  if (!hit || !(el === hit || containsComposed(el, hit) || containsComposed(hit, el)))
    return { t: "resolved", ok: false, reason: "obscured", detail: `covered by <${hit?.tagName.toLowerCase()}>` };
  return { t: "resolved", ok: true, x, y, label: nameOf(el), rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } };
}

function check(a: any, params: Record<string, string>): { ok: boolean; observed: string } {
  const fill = (x: string) => x.replace(/\{\{(\w+)\}\}/g, (_, k) => params[k] ?? "");
  const keys = [...new URLSearchParams(location.search).keys()];            // what the page had, without the values (they can be names, ids or tokens)
  const observed = `${location.pathname}${keys.length ? "?" + keys.map(k => `${k}=…`).join("&") : ""} | ${(deepQueryAll("h1")[0]?.textContent ?? "").trim().slice(0, 80)}`;
  if (a.kind === "url_matches") {
    // {{param}} in a pattern is filled with the regex-escaped value; a space also matches _, + and %20 (wiki-style URLs). Templated patterns ignore case.
    const templated = /\{\{\w+\}\}/.test(a.pattern);
    const pat = a.pattern.replace(/\{\{(\w+)\}\}/g, (_: string, k: string) => (params[k] ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "(?:[ _+]|%20)"));
    let ok = false; try { ok = new RegExp(pat, templated ? "i" : "").test(location.href); } catch { ok = location.href.includes(a.pattern); }
    return { ok, observed };
  }
  if (a.kind === "text_visible") return { ok: deepText().toLowerCase().includes(fill(a.text).toLowerCase()), observed };
  if (a.kind === "element_exists") return { ok: matches(a.target, params).length > 0, observed };
  return { ok: false, observed: "unknown assertion" };
}
/** What pressing Enter would do right now: the name of the focused button/link, or of the default submit button of the focused field's form. Never a value. */
function enterLabel(): string | undefined {
  let a: Element | null = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  if (!a || a === document.body || a instanceof HTMLTextAreaElement) return undefined;      // Enter in a textarea is a newline
  if (/^(button|a|summary)$/i.test(a.tagName) || a.getAttribute("role") === "button" || (a instanceof HTMLInputElement && /^(submit|button|image)$/.test(a.type))) return nameOf(a) || (a as HTMLInputElement).value || undefined;
  const form = (a as HTMLInputElement).form;
  const b = form?.querySelector("button:not([type=button]):not([type=reset]), input[type=submit], input[type=image]");
  return b ? nameOf(b) || (b as HTMLInputElement).value || undefined : undefined;
}
function selectOption(t: Target, value: string, params: Record<string, string>): { ok: boolean; detail: string } {
  const els = matches(t, params).filter((e): e is HTMLSelectElement => e instanceof HTMLSelectElement);
  if (els.length !== 1) return { ok: false, detail: `${els.length} select matches` };
  const want = value.toLowerCase();
  const exact = [...els[0].options].filter(o => o.text.trim().toLowerCase() === want || o.value.toLowerCase() === want);
  const partial = exact.length ? [] : [...els[0].options].filter(o => want && o.text.toLowerCase().includes(want));
  const pool = exact.length ? exact : partial;
  if (pool.length > 1) return { ok: false, detail: `${pool.length} options match "${value}" (${pool.slice(0, 4).map(o => o.text.trim()).join(", ")}): choose the exact option in the skill` };   // never the first of several
  const opt = pool[0];
  if (!opt) return { ok: false, detail: `no option "${value}"` };
  els[0].value = opt.value;                                  // native <select> popups can't be driven by CDP mouse events; this fires a script `change` (isTrusted=false)
  els[0].dispatchEvent(new Event("input", { bubbles: true })); els[0].dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true, detail: `selected "${opt.text.trim()}" (script event)` };
}

// ---- On-page run indicator: rings the element about to be acted on and shows "Step n of m: ..." with its own Stop button.
// Closed shadow root: invisible to the resolver (deepQueryAll), checkpoints (deepText) and the recorder, so it can never be matched, read or recorded as part of the page.
const HUD_ID = "showonce-hud";
function showHud(h: HudInfo | null) {
  document.getElementById(HUD_ID)?.remove();
  if (!h) return;
  const host = document.createElement("div"); host.id = HUD_ID;
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none";
  const root = host.attachShadow({ mode: "closed" });
  const fromTop = !h.rect || h.rect.y + h.rect.h / 2 > innerHeight / 2;      // keep the banner (and its button) on the opposite half from the target
  const color = h.tone === "wait" ? "#d99a1f" : "#e0452b";
  const style = document.createElement("style");
  style.textContent = `.ring{position:fixed;box-sizing:border-box;border:3px solid ${color};border-radius:6px;box-shadow:0 0 0 4px ${color}33;pointer-events:none;transition:all .15s}
    .bar{position:fixed;left:50%;transform:translateX(-50%);${fromTop ? "top" : "bottom"}:12px;display:flex;align-items:center;gap:10px;max-width:min(560px,92vw);padding:8px 8px 8px 14px;border-radius:999px;background:#14181c;color:#f5f6f4;font:500 13px/1.3 system-ui,sans-serif;box-shadow:0 4px 18px #0006;pointer-events:none}
    .dot{width:8px;height:8px;border-radius:50%;background:${color};flex:none}.t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.n{opacity:.65;white-space:nowrap}
        .badge{position:absolute;left:-3px;top:-14px;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px;background:${color};color:#fff;font:700 11px/18px system-ui,sans-serif;text-align:center}
    button{pointer-events:auto;font:600 12px system-ui,sans-serif;border:0;border-radius:999px;padding:6px 12px;background:#e0452b;color:#fff;cursor:pointer}button:disabled{opacity:.6;cursor:default}`;
  root.append(style);
  for (const m of h.marks ?? []) {
    const ring = document.createElement("div"); ring.className = "ring"; Object.assign(ring.style, { left: `${m.rect.x - 3}px`, top: `${m.rect.y - 3}px`, width: `${m.rect.w + 6}px`, height: `${m.rect.h + 6}px` });
    const badge = document.createElement("span"); badge.className = "badge"; badge.textContent = String(m.n); ring.append(badge); root.append(ring);
  }
  if (h.rect) { const ring = document.createElement("div"); ring.className = "ring"; Object.assign(ring.style, { left: `${h.rect.x - 3}px`, top: `${h.rect.y - 3}px`, width: `${h.rect.w + 6}px`, height: `${h.rect.h + 6}px` }); root.append(ring); }
  const bar = document.createElement("div"); bar.className = "bar"; bar.setAttribute("role", "status");
  const dot = document.createElement("span"); dot.className = "dot";
  const n = document.createElement("span"); n.className = "n"; n.textContent = `ShowOnce · ${h.step} of ${h.total}`;
  const t = document.createElement("span"); t.className = "t"; t.textContent = h.text;
  const stop = document.createElement("button"); stop.type = "button"; stop.textContent = "Stop";
  stop.addEventListener("click", () => { stop.disabled = true; stop.textContent = "Stopping…"; chrome.runtime.sendMessage({ t: "run:stop" }).catch?.(() => {}); });
  bar.append(dot, n, t, stop); root.append(bar);
  document.documentElement.append(host);
}

chrome.runtime.onMessage.addListener((m: ToContent, _s, reply) => {
  if (m.t === "record") { recording = m.on; reply({ ok: true }); }
  else if (m.t === "ping") reply({ ok: true });
  else if (m.t === "resolve") reply(resolve(m.target as Target, m.params));
  else if (m.t === "check") reply(check(m.assert, m.params));
  else if (m.t === "selectOption") reply(selectOption(m.target as Target, m.value, m.params));
  else if (m.t === "scroll") { window.scrollBy(0, m.dy); reply({ ok: true }); }
  else if (m.t === "loginwall") reply({ wall: loginWall() })
  else if (m.t === "enterlabel") reply({ label: enterLabel() });
  else if (m.t === "heading") reply({ heading: pageHeading() });
  else if (m.t === "hud") { showHud(m.show); reply({ ok: true }); }
  return true;
});

// After each navigation the content script restarts: ask the service worker whether this tab is being recorded.
chrome.runtime.sendMessage({ t: "hello" }, r => { if (chrome.runtime.lastError) return; if (r?.recording) recording = true; if (r?.hud) showHud(r.hud); });   // a run's indicator survives page loads

// Evidence for the local isTrusted fixture only.
if (location.pathname.endsWith("click-test.html")) document.addEventListener("click", e =>
  document.documentElement.setAttribute("data-last-click-trusted", String(e.isTrusted)), true);
