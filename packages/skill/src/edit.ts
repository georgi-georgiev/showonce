import type { Issue, ParsedSkill } from "./parse";
import type { Param, SkillBody, Step, Target } from "./schema";

/**
 * Editing rules shared by the web guided editor and the side-panel review.
 * Everything here is pure and immutable: it returns a new skill and never touches its input.
 * Callers still run parseSkill on the serialized result before saving or running (skills are data).
 */
export type Doc = Pick<ParsedSkill, "frontmatter" | "instructions" | "body">;
export type Check = SkillBody["checkpoints"][number];

export const PARAM_TYPES: Record<Param["type"], string> = { string: "Text", number: "Number", date: "Date", month: "Month", enum: "Choice", boolean: "Yes / No" };
export const RISK_LABELS: Record<Step["risk"], string> = { none: "Safe", destructive: "Deletes something", payment: "Costs money" };
export type StepKind = "click" | "type" | "navigate" | "press" | "wait" | "scroll";
export const STEP_KINDS: Record<StepKind, string> = { click: "Click something", type: "Type into a field", navigate: "Open a page", press: "Press a key", wait: "Wait", scroll: "Scroll down" };
export const ROLES = ["button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "tab", "menuitem"];

export const targetText = (t?: Target) => t ? Object.entries(t).map(([k, v]) => `${k}: ${v}`).join(", ") : "";
export function assertText(a: Check["assert"]): string {
  if (a.kind === "url_matches") return `The address contains ${a.pattern}`;
  if (a.kind === "text_visible") return `The page shows "${a.text}"`;
  return `An element exists (${targetText(a.target)})`;
}
export const assertValue = (a: Check["assert"]): string => a.kind === "text_visible" ? a.text : a.kind === "url_matches" ? a.pattern : a.target.name ?? a.target.text ?? "";
export const uses = (body: SkillBody, name: string) => JSON.stringify([body.steps, body.checkpoints]).includes(`{{${name}}}`) || body.steps.some(s => s.when === name);
export const nextId = (prefix: string, ids: string[]) => { let n = ids.length + 1; while (ids.includes(`${prefix}${n}`)) n++; return `${prefix}${n}`; };

const withBody = (d: Doc, b: Partial<SkillBody>): Doc => ({ ...d, body: { ...d.body, ...b } });
const anchored = (body: SkillBody, stepId: string) => body.checkpoints.some(c => c.after === stepId);

export const setName = (d: Doc, name: string): Doc => ({ ...d, frontmatter: { ...d.frontmatter, name } });
export const setDescription = (d: Doc, description: string): Doc => ({ ...d, frontmatter: { ...d.frontmatter, description } });
export const setParam = (d: Doc, i: number, patch: Partial<Param>): Doc => withBody(d, { params: d.body.params.map((p, k) => k === i ? { ...p, ...patch } : p) });
/** A step with a check after it can't be conditional or skippable, or the check would have nothing to run after. */
export function setStep(d: Doc, i: number, patch: Partial<Step>): Doc {
  const cur = d.body.steps[i]; if (!cur) return d;
  // only block turning skipping/conditions ON; clearing them stays possible so a draft can be fixed
  const p = anchored(d.body, cur.id) ? { ...patch, ...(patch.when ? { when: undefined } : {}), ...(patch.optional ? { optional: undefined } : {}) } : patch;
  return withBody(d, { steps: d.body.steps.map((s, k) => k === i ? { ...s, ...p } : s) });
}
export const setCheck = (d: Doc, i: number, patch: Partial<Check>): Doc => withBody(d, { checkpoints: d.body.checkpoints.map((c, k) => k === i ? { ...c, ...patch } : c) });
export function setCheckValue(d: Doc, i: number, v: string): Doc {
  return withBody(d, { checkpoints: d.body.checkpoints.map((c, k) => {
    if (k !== i) return c; const a = c.assert;
    return { ...c, assert: a.kind === "text_visible" ? { ...a, text: v } : a.kind === "url_matches" ? { ...a, pattern: v } : { ...a, target: { ...a.target, name: v } } };
  }) });
}
export function moveStep(d: Doc, i: number, dir: -1 | 1): Doc {
  const j = i + dir; if (i < 0 || j < 0 || j >= d.body.steps.length || i >= d.body.steps.length) return d;
  const s = [...d.body.steps]; [s[i], s[j]] = [s[j], s[i]]; return withBody(d, { steps: s });
}
export function removeStep(d: Doc, i: number): { doc: Doc; removedChecks: number } {
  const st = d.body.steps[i]; if (!st || d.body.steps.length === 1) return { doc: d, removedChecks: 0 };
  const kept = d.body.checkpoints.filter(c => c.after !== st.id);
  return { doc: withBody(d, { steps: d.body.steps.filter((_, k) => k !== i), checkpoints: kept }), removedChecks: d.body.checkpoints.length - kept.length };
}
export const removeParam = (d: Doc, i: number): Doc => { const p = d.body.params[i]; return !p || uses(d.body, p.name) ? d : withBody(d, { params: d.body.params.filter((_, k) => k !== i) }); };
export const removeCheck = (d: Doc, i: number): Doc => withBody(d, { checkpoints: d.body.checkpoints.filter((_, k) => k !== i) });

export const paramNameError = (name: string, existing: string[]): string =>
  !name ? "" : !/^[a-z][a-z0-9_]*$/.test(name) ? "Use lowercase letters, digits and underscores, starting with a letter" : existing.includes(name) ? "That name is taken" : "";
export function addParam(d: Doc, spec: { name: string; type: Param["type"]; label?: string }): { doc: Doc } | { error: string } {
  const error = spec.name ? paramNameError(spec.name, d.body.params.map(p => p.name)) : "Give the input a name";
  if (error) return { error };
  const p: Param = { name: spec.name, type: spec.type, description: spec.label || spec.name, required: true, secret: false, ...(spec.type === "enum" ? { options: ["Option 1", "Option 2"] } : {}) };
  return { doc: withBody(d, { params: [...d.body.params, p] }) };
}

export interface NewStep { kind: StepKind; description?: string; role?: string; name?: string; value?: string; url?: string }
export function addStep(d: Doc, spec: NewStep): Doc {
  const { kind, role = "button", name = "", value = "" } = spec; const url = spec.url ?? d.body.allowedOrigins[0] ?? "";
  const needsTarget = kind === "click" || kind === "type";
  const desc = spec.description || { click: `Click ${role} "${name}"`, type: `Type into ${name}`, navigate: `Open ${url}`, press: `Press ${value}`, wait: "Wait", scroll: "Scroll down" }[kind];
  const step: Step = { id: nextId("s", d.body.steps.map(s => s.id)), action: kind, risk: "none", description: desc,
    ...(needsTarget ? { target: { role, name } } : {}), ...(kind === "navigate" ? { url } : {}),
    ...(kind === "type" || kind === "press" ? { value } : {}), ...(kind === "wait" ? { value: value || "1000" } : {}), ...(kind === "scroll" ? { value: value || "600" } : {}) };
  return withBody(d, { steps: [...d.body.steps, step] });
}

export interface NewCheck { after: string; kind: Check["assert"]["kind"]; text: string; role?: string; description?: string }
/** Steps a check can attach to: the ones that always run. */
export const anchorSteps = (body: SkillBody): Step[] => body.steps.filter(s => !s.optional && !s.when);
/** The step a new check should attach to: `after` if it still exists and always runs, else the last such step ("" if none). */
export const anchorAfter = (body: SkillBody, after: string): string => { const a = anchorSteps(body); return a.some(s => s.id === after) ? after : a[a.length - 1]?.id ?? ""; };
export function addCheck(d: Doc, spec: NewCheck): Doc {
  const { kind, text } = spec;
  const assert: Check["assert"] = kind === "text_visible" ? { kind, text } : kind === "url_matches" ? { kind, pattern: text } : { kind, target: { role: spec.role ?? "heading", name: text } };
  const c: Check = { id: nextId("c", d.body.checkpoints.map(x => x.id)), after: spec.after, timeoutMs: 8000, description: spec.description || assertText(assert), assert };
  return withBody(d, { checkpoints: [...d.body.checkpoints, c] });
}

/** Lowering a safety mark must be a deliberate act. */
export const needsRiskConfirm = (was: Step["risk"], next: Step["risk"]) => was !== "none" && next === "none";

export function parseOrigin(input: string, existing: string[] = []): { origin: string } | { error: string } {
  let o: string;
  try { const u = new URL(/^https?:\/\//.test(input.trim()) ? input.trim() : `https://${input.trim()}`); if (!/^https?:$/.test(u.protocol) || !/^([a-z0-9-]+\.)+[a-z]{2,}$|^localhost$/i.test(u.hostname)) throw 0; o = u.origin; }
  catch { return { error: "Enter a site like example.com or https://example.com" }; }
  return existing.includes(o) ? { error: "Already allowed" } : { origin: o };
}
export function canRemoveOrigin(body: SkillBody, origin: string): { ok: true } | { ok: false; reason: string } {
  if (body.allowedOrigins.length === 1) return { ok: false, reason: "A skill needs at least one site" };
  if (body.steps.some(s => s.action === "navigate" && s.url?.startsWith(origin))) return { ok: false, reason: "A step opens a page on this site" };
  return { ok: true };
}

/** Issue paths name an item by id/name (semantic checks) or by array index (zod shape checks); map both back onto the item they belong to. */
export const issuesFor = (issues: Issue[], kind: "params" | "steps" | "checkpoints", key: string, index: number): Issue[] =>
  issues.filter(i => { const m = /^(?:skill\.)?(params|steps|checkpoints)\.([^.]+)/.exec(i.path); return !!m && m[1] === kind && (m[2] === key || m[2] === String(index)); });
