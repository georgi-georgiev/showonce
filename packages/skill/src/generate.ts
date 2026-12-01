import YAML from "yaml";
import type { RecordedEvent } from "./events";
import type { SkillBody, Param, Step } from "./schema";

const MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];
const slug = (s: string, fallback: string) => (s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || fallback);
const q = (s: string) => JSON.stringify(s);

export interface GenerateOptions { title?: string }

/**
 * Deterministic fallback generator (no LLM). Also the baseline the LLM output is compared against.
 * Heuristics: typed/selected values become parameters; later navigations become checkpoints, not steps.
 */
/** Headings that carry a count, date or id differ between runs; a long one is probably a sentence, not a title. */
const usableHeading = (h: string) => h.length >= 3 && h.length <= 60 && !/\d{3,}/.test(h);

export function generateSkillMarkdown(events: RecordedEvent[], opts: GenerateOptions = {}): string {
  if (!events.length) throw new Error("No events recorded");
  const origins = [...new Set(events.map(e => { try { return new URL(e.url).origin; } catch { return ""; } }).filter(Boolean))];
  const params: Param[] = [];
  const steps: Step[] = [];
  const checkpoints: SkillBody["checkpoints"] = [];
  const used = new Set<string>();
  let prevHeading: string | undefined;        // a heading the page already showed before the action proves nothing
  const headingChecks = new Set<string>();   // already anchored to the action that caused the navigation
  let n = 0;
  const id = () => `s${++n}`;
  let lastUrl = events[0].url;

  const target = (e: RecordedEvent) => {
    const t: Record<string, unknown> = {};
    if (e.testId) t.testId = e.testId; else {
      if (e.role) t.role = e.role;
      if (e.name) t.name = e.name; else if (e.text) t.text = e.text;
      if (e.name && e.aka?.length) t.aka = e.aka;
      if (e.section) t.section = e.section;
      if (e.role === "link" && e.href) t.href = e.href;
    }
    if (!Object.keys(t).length && e.css) t.css = e.css;
    return t as Step["target"];
  };
  const paramFor = (e: RecordedEvent): string => {
    let name = slug(e.name ?? e.text ?? "", "value"); let i = 2; const base = name;
    while (used.has(name)) name = `${base}_${i++}`;
    used.add(name);
    const isMonth = !!e.value && MONTHS.includes(e.value.toLowerCase());
    const isNum = !!e.value && /^\d+(\.\d+)?$/.test(e.value);
    params.push({ name, type: isMonth ? "month" : isNum ? "number" : "string", description: `Value for "${e.name ?? e.text ?? name}"`, required: true, example: e.value, secret: false });
    return name;
  };

  steps.push({ id: id(), action: "navigate", description: `Open ${events[0].url}`, url: events[0].url, risk: "none" });
  let sawFirstNav = false;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.kind === "navigate") {
      if (!sawFirstNav) { sawFirstNav = true; prevHeading = e.heading; continue; }
      // A navigation that follows an action is its consequence -> checkpoint on the previous step.
      const prev = steps[steps.length - 1];
      try { const p = new URL(e.url).pathname.split("/").filter(Boolean)[0]; if (p && prev.action !== "navigate") checkpoints.push({ id: `c${checkpoints.length + 1}`, after: prev.id, description: `Navigated to /${p}…`, assert: { kind: "url_matches", pattern: `/${p}` }, timeoutMs: 8000 }); } catch {}
      // The page's main heading, when the recording noted one, is a stronger proof that the result page appeared than the address.
      if (e.heading && prev.action !== "navigate" && usableHeading(e.heading) && e.heading !== prevHeading) { const cid = `c${checkpoints.length + 1}`; headingChecks.add(cid); checkpoints.push({ id: cid, after: prev.id, description: `Page shows the heading “${e.heading}”`, assert: { kind: "text_visible", text: e.heading }, timeoutMs: 8000 }); }
      prevHeading = e.heading ?? prevHeading; lastUrl = e.url; continue;
    }
    if (e.kind === "input" || e.kind === "select") {
      const p = paramFor(e); const sid = id();
      steps.push({ id: sid, action: e.kind === "input" ? "type" : "select", description: `${e.kind === "input" ? "Enter" : "Choose"} ${p} in ${e.name ?? "field"}`, target: target(e), value: `{{${p}}}`, risk: "none" });
      checkpoints.push({ id: `c${checkpoints.length + 1}`, after: sid, description: `Page reflects ${p}`, assert: { kind: "text_visible", text: `{{${p}}}` }, timeoutMs: 8000 });
      // text_visible right after typing is too weak on most sites: move it to after the next action instead.
      continue;
    }
    if (e.kind === "key") { steps.push({ id: id(), action: "press", description: `Press ${e.value ?? "Enter"}`, value: e.value ?? "Enter", risk: "none" }); continue; }
    if (e.kind === "click") {
      // Clicks on the field we just typed into are focus clicks; the type step focuses by itself.
      const nxt = events[i + 1];
      if (nxt && (nxt.kind === "input" || nxt.kind === "select") && nxt.name === e.name) continue;
      const prev = steps[steps.length - 1];
      if (prev && prev.action === "type" && prev.target?.name && prev.target.name === e.name) continue;
      // A click right before typing into a *different* field only reveals/focuses it (collapsed header search, modal): skip it where the field is already there.
      const revealsField = !!nxt && (nxt.kind === "input" || nxt.kind === "select") && riskOf(e) === "none";
      steps.push({ id: id(), action: "click", description: `Click ${e.role ?? "element"} "${e.name ?? e.text ?? ""}"`, target: target(e), ...(revealsField ? { optional: true } : {}), risk: riskOf(e) });
    }
  }
  // Re-anchor text_visible checkpoints to the step *after* the typing (submit / next click) so results have time to render.
  for (const c of checkpoints) {
    if (c.assert.kind !== "text_visible" || headingChecks.has(c.id)) continue;
    const idx = steps.findIndex(s => s.id === c.after);
    const next = steps[idx + 1];
    if (next) c.after = next.id; else c.after = steps[idx].id;
  }
  // Any recorded example that reappears in a target (e.g. the result link named after the search term) must stay a parameter.
  const sub = (v: string | undefined) => { if (!v) return v; let o = v; for (const p of params) if (p.example && p.example.length > 1) o = o.replace(new RegExp(p.example.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), `{{${p.name}}}`); return o; };
  for (const st of steps) { st.description = sub(st.description)!; if (st.target) { st.target.name = sub(st.target.name); st.target.text = sub(st.target.text); if (st.target.aka) st.target.aka = st.target.aka.map(a => sub(a)!); } if (st.url) st.url = st.action === "navigate" ? st.url : sub(st.url); }
  // A recorded heading that contains a typed value stays a parameter: "Marie Curie" -> "{{title}}".
  for (const c of checkpoints) if (headingChecks.has(c.id) && c.assert.kind === "text_visible") { c.assert.text = sub(c.assert.text)!; c.description = sub(c.description)!; }
  // The echo check ("page reflects <typed value>") is subsumed by a heading check that says the same thing and says it about the result page.
  const headingTexts = new Set(checkpoints.filter(c => headingChecks.has(c.id) && c.assert.kind === "text_visible").map(c => (c.assert as { text: string }).text));
  for (let i = checkpoints.length - 1; i >= 0; i--) { const c = checkpoints[i]; if (!headingChecks.has(c.id) && c.assert.kind === "text_visible" && headingTexts.has(c.assert.text)) checkpoints.splice(i, 1); }
  const body: SkillBody = { version: 1, allowedOrigins: origins, params, steps, checkpoints: dedupe(checkpoints) };
  const name = slug(opts.title ?? `${hostOf(events[0].url).split(".").slice(0, -1).join("_") || "site"}_task`, "recorded-task").replace(/_/g, "-");
  const doc = YAML.stringify(body, { lineWidth: 0 });
  return `---\nname: ${name}\ndescription: ${q(`Recorded task on ${hostOf(events[0].url)}: ${steps.filter(s => s.action !== "navigate").map(s => s.description.replace(/\{\{(\w+)\}\}/g, "<$1>")).slice(0, 3).join("; ")}`)}\n---\n\n# ${name}\n\nGenerated from one demonstration. Review parameters (each value seen in the recording is shown as an example, never as a default) and checkpoints before running.\n\n\`\`\`yaml skill\n${doc.trimEnd()}\n\`\`\`\n`;
}

const DESTRUCTIVE = /\b(delete|remove|destroy|erase|cancel (subscription|order|account)|close account|unsubscribe|revoke|deactivate|archive)\b/i;
const PAYMENT = /\b(pay|buy|purchase|checkout|place order|subscribe|donate|confirm order|add funds|transfer|send money)\b/i;
export function riskOf(e: { name?: string; text?: string }): "none" | "destructive" | "payment" {
  const s = `${e.name ?? ""} ${e.text ?? ""}`;
  return PAYMENT.test(s) ? "payment" : DESTRUCTIVE.test(s) ? "destructive" : "none";
}
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "site"; } };
function dedupe<T extends { id: string; after: string; assert: unknown }>(cs: T[]): T[] {
  const seen = new Set<string>(); const out: T[] = [];
  for (const c of cs) { const k = c.after + JSON.stringify(c.assert); if (!seen.has(k)) { seen.add(k); out.push(c); } }
  return out.map((c, i) => ({ ...c, id: `c${i + 1}` }));
}

const FENCE = "```";
/** One-shot example for the LLM prompt: small models follow a concrete file far better than prose. Keep in sync with examples/open-library-search.SKILL.md. */
const EXAMPLE_SKILL = [
  "---", "name: open-library-search-book", "description: Search Open Library by title and open the first matching book page.", "---", "",
  "# Open Library: find a book by title", "", "Searches openlibrary.org for a title and opens the top result. Vary only `title`.", "",
  FENCE + "yaml skill", "version: 1", 'allowedOrigins: ["https://openlibrary.org"]',
  "params:", "  - name: title", "    type: string", "    description: Book title to search for", "    required: true", "    example: Dune",
  "steps:", "  - id: s1", "    action: navigate", "    description: Open Open Library home", "    url: https://openlibrary.org/",
  "  - id: s2", "    action: click", "    description: Open the search box (the header search opens a modal)", "    target: { role: button, name: Search }", "    optional: true",
  "  - id: s3", "    action: type", "    description: Type the title into the search box", "    target: { role: searchbox, name: Search }", '    value: "{{title}}"',
  "  - id: s4", "    action: press", "    description: Submit the search", "    value: Enter",
  "  - id: s5", "    action: click", "    description: Open the first result", "    target: { role: link, href: /works/, nth: 0 }",
  "checkpoints:", "  - id: c1", "    after: s4", "    description: Results page shows the searched title", '    assert: { kind: text_visible, text: "{{title}}" }',
  "  - id: c2", "    after: s5", "    description: Landed on a book page", '    assert: { kind: url_matches, pattern: "/works/OL" }',
  FENCE,
].join("\n");

/** Prompt for the LLM generator. Input must already be sanitized. */
export function buildGenerationPrompt(events: RecordedEvent[], issues?: string[]): string {
  return `You convert ONE recorded browser demonstration into a reusable SKILL.md.
Output ONLY the markdown file, nothing else.

Format: YAML frontmatter (name: kebab-case, description: one sentence), a short human-readable instruction section,
then exactly one fenced block starting with \`\`\`yaml skill containing:
  version: 1
  allowedOrigins: [origins seen]
  params: [{name (snake_case), type: string|number|date|month|enum|boolean, description, required, example}]
  steps: [{id, action: navigate|click|type|select|press|wait|scroll, description, target:{role,name,aka,text,section,testId,href,css,nth}, url, value, optional (click only), when (name of a boolean param), risk: none|destructive|payment}]
  checkpoints: [{id, after: stepId, description, assert: {kind: url_matches|text_visible|element_exists, ...}, timeoutMs}]

Rules:
- NEVER hardcode a value that should vary. Typed or selected values become params; steps use {{param}}. Put the recorded value only in "example".
- If a value is a month/date/year, propose month/date params (e.g. "August 2026" => month + year), so the user can verify.
- Prefer stable targets: role + accessible name (+ section). For links, copy \`href\` (a path prefix such as /works/) from the recording when present: it tells result links apart from same-named links (e.g. series vs book). Copy \`aka\` (alternate names) from the recording when present. Avoid css unless nothing else exists. Use nth only if the recording had duplicate matches.
- Set optional: true on a click that only opens or focuses UI needed by the next typing step (opening a search box, clicking the field). It is then skipped on page layouts where that UI is already visible. Never set it on clicks that change data, and never anchor a checkpoint after an optional step.
- An enum param always lists its allowed values in options: [..], exactly as they appear on the page (for example the labels of the radio buttons).
- A yes/no choice that varies between runs (a checkbox, a toggle, an optional extra) becomes a boolean param, and the step that performs it carries when: <param>. Never express such a condition only in the description. Never anchor a checkpoint after a step with when or optional.
- Navigations that follow an action are consequences: express them as checkpoints (url_matches / text_visible using {{param}}), not steps.
- Mark risk: destructive for delete/remove/cancel; risk: payment for buy/pay/checkout/subscribe. When unsure, choose the risky label.
- A navigate event may carry \`heading\`, the main heading of the page it landed on. Prefer a text_visible checkpoint on that heading (with typed values written as {{param}}) after the action that caused the navigation, unless it contains a count, date or id.\n- Add a checkpoint after the step that should produce a visible result, asserting that the result reflects the requested parameter.
- Never include secrets. Only use origins from the recording.
- Output must start with the line \`---\` (frontmatter). Step ids are s1, s2, ...; checkpoint ids are c1, c2, ...; templates are written {{name}} with no spaces.

Example of a correct output for a DIFFERENT site (match this structure exactly, including the \`\`\`yaml skill fence):
${EXAMPLE_SKILL}
${issues?.length ? `\nYour previous attempt failed validation:\n- ${issues.join("\n- ")}\nFix these.\n` : ""}
Recorded events (JSON, in order):
${JSON.stringify(events)}`;
}
