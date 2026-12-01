import type { SkillBody } from "./schema";

export interface Lint { path: string; message: string }

const SOLE_PLACEHOLDER = /^\s*\{\{(\w+)\}\}\s*$/;

/**
 * Advisory findings about checks that cannot catch a failure. Never blocks saving: a skill with weak checks still runs,
 * but the author should know the run will not notice if the page did something else.
 */
export function lintSkill(body: SkillBody): Lint[] {
  const out: Lint[] = [];
  if (!body.checkpoints.length) { out.push({ path: "checkpoints", message: "No checks. A run cannot tell whether it reached the right page or result." }); return out; }
  const order = new Map(body.steps.map((s, i) => [s.id, i]));
  const typed = (param: string, before: number) => body.steps.some((s, i) => i <= before && s.action === "type" && s.value && new RegExp(`\\{\\{${param}\\}\\}`).test(s.value));
  for (const c of body.checkpoints) {
    const at = order.get(c.after) ?? -1;
    if (c.assert.kind === "url_matches") {
      const p = c.assert.pattern.trim();
      const segs = p.split(/[/?#]/).filter(Boolean);
      if (!p.includes("{{") && segs.length <= 1)
        out.push({ path: `checkpoints.${c.id}`, message: `“${p}” is a short address fragment that other pages on the site may share, so this check could pass on the wrong page. Add the part that changes (for example a result id) or use a text or element check.` });
    } else if (c.assert.kind === "text_visible") {
      const m = SOLE_PLACEHOLDER.exec(c.assert.text);
      if (m && typed(m[1], at))
        out.push({ path: `checkpoints.${c.id}`, message: `This only looks for the text the run typed (${m[1]}), which may still sit in the search box. Check for something the site adds, such as a result heading.` });
    }
  }
  const last = body.steps.length - 1;
  const covered = body.checkpoints.some(c => (order.get(c.after) ?? -1) >= last - 1);
  if (!covered) out.push({ path: "checkpoints", message: "Nothing checks the last steps, so a run can end on the wrong page and still count as succeeded." });
  return out;
}
