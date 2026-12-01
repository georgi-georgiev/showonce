import YAML from "yaml";
import { FrontmatterSchema, SkillBodySchema, type Frontmatter, type SkillBody } from "./schema";

export interface ParsedSkill { frontmatter: Frontmatter; instructions: string; body: SkillBody }
export interface Issue { path: string; message: string }
/** `draft` is set when the file is well-formed but fails semantic checks, so an editor can still show it next to the problems. It is never safe to save or run. */
export type ParseResult = { ok: true; skill: ParsedSkill; issues: Issue[] } | { ok: false; issues: Issue[]; draft?: ParsedSkill };

const FM = /^---\n([\s\S]*?)\n---\n/;
const BLOCK = /```yaml skill\n([\s\S]*?)\n```/;
const PLACEHOLDER = /\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g;

/** Parse + validate SKILL.md. Semantic checks go beyond the zod shape. */
export function parseSkill(md: string): ParseResult {
  const issues: Issue[] = [];
  const fm = FM.exec(md);
  if (!fm) return { ok: false, issues: [{ path: "frontmatter", message: "Missing --- frontmatter ---" }] };
  const blk = BLOCK.exec(md);
  if (!blk) return { ok: false, issues: [{ path: "body", message: "Missing fenced ```yaml skill block" }] };

  let fmRaw: unknown, bodyRaw: unknown;
  try { fmRaw = YAML.parse(fm[1]); bodyRaw = YAML.parse(blk[1]); }
  catch (e) { return { ok: false, issues: [{ path: "yaml", message: String(e) }] }; }

  const f = FrontmatterSchema.safeParse(fmRaw);
  const b = SkillBodySchema.safeParse(bodyRaw);
  if (!f.success) issues.push(...f.error.issues.map(i => ({ path: "frontmatter." + i.path.join("."), message: i.message })));
  if (!b.success) issues.push(...b.error.issues.map(i => ({ path: "skill." + i.path.join("."), message: i.message })));
  if (!f.success || !b.success) return { ok: false, issues };

  const body = b.data;
  const params = new Set(body.params.map(p => p.name));
  const stepIds = new Set(body.steps.map(s => s.id));
  const used = new Set<string>();
  const scan = (s: string | undefined, where: string) => {
    if (!s) return;
    for (const m of s.matchAll(PLACEHOLDER)) {
      used.add(m[1]);
      if (!params.has(m[1])) issues.push({ path: where, message: `Unknown parameter {{${m[1]}}}` });
    }
  };
  if (stepIds.size !== body.steps.length) issues.push({ path: "steps", message: "Duplicate step ids" });
  for (const s of body.steps) {
    scan(s.url, `steps.${s.id}.url`); scan(s.value, `steps.${s.id}.value`);
    scan(s.target?.name, `steps.${s.id}.target.name`); scan(s.target?.text, `steps.${s.id}.target.text`);
    if (s.when) {
      const p = body.params.find(q => q.name === s.when);
      if (!p) issues.push({ path: `steps.${s.id}.when`, message: `Unknown parameter ${s.when}` });
      else if (p.type !== "boolean") issues.push({ path: `steps.${s.id}.when`, message: `when needs a boolean parameter, ${s.when} is ${p.type}` });
      used.add(s.when);
    }
    if (s.optional && s.action !== "click") issues.push({ path: `steps.${s.id}.optional`, message: "optional is only allowed on click steps" });
    if (s.action === "navigate" && s.url && !body.allowedOrigins.some(o => s.url!.startsWith(o)))
      issues.push({ path: `steps.${s.id}.url`, message: "URL outside allowedOrigins" });
  }
  for (const c of body.checkpoints) {
    if (!stepIds.has(c.after)) issues.push({ path: `checkpoints.${c.id}.after`, message: `Unknown step ${c.after}` });
    else if (body.steps.find(s => s.id === c.after)?.optional || body.steps.find(s => s.id === c.after)?.when) issues.push({ path: `checkpoints.${c.id}.after`, message: `Checkpoint after optional or conditional step ${c.after} could be skipped; anchor it to a required step` });
    if (c.assert.kind === "text_visible") scan(c.assert.text, `checkpoints.${c.id}.assert.text`);
    if (c.assert.kind === "url_matches") scan(c.assert.pattern, `checkpoints.${c.id}.assert.pattern`);
  }
  for (const p of body.params) if (p.type === "enum" && !p.options?.length) issues.push({ path: `params.${p.name}.options`, message: "An enum parameter needs a non-empty options list" });
  for (const p of body.params) if (!used.has(p.name)) issues.push({ path: `params.${p.name}`, message: "Parameter is never used" });

  const hard = issues.some(i => !i.message.endsWith("never used"));
  const instructions = md.slice(fm[0].length).replace(BLOCK, "").trim();
  const skill = { frontmatter: f.data, instructions, body };
  if (hard) return { ok: false, issues, draft: skill };
  return { ok: true, skill, issues };
}

export function renderTemplate(tpl: string, values: Record<string, string | number | boolean>): string {
  return tpl.replace(PLACEHOLDER, (_, k) => {
    if (!(k in values)) throw new Error(`Missing value for {{${k}}}`);
    return String(values[k]);
  });
}
