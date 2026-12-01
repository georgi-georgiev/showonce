import { buildGenerationPrompt, generateSkillMarkdown, lintSkill, parseSkill, sanitizeEvents, type RecordedEvent } from "@showonce/skill";

const hasLLM = () => !!process.env.AI_GATEWAY_API_KEY;

/** Vercel AI Gateway (OpenAI-compatible). Requires AI_GATEWAY_API_KEY; the key stays server-side. */
async function complete(prompt: string, max = 4000): Promise<string> {
  const r = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.AI_GATEWAY_API_KEY}` },
    body: JSON.stringify({ model: process.env.AI_GATEWAY_MODEL ?? "google/gemini-2.5-flash-lite", max_tokens: max, messages: [{ role: "user", content: prompt }] }),
  });
  if (!r.ok) {
    const detail = await r.text().then(t => { try { return (JSON.parse(t) as { error?: { message?: string } }).error?.message ?? ""; } catch { return ""; } }).catch(() => "");
    throw new Error(`Gateway ${r.status}${detail ? `: ${detail.slice(0, 160)}` : ""}`);
  }
  const j = (await r.json()) as { choices: { message: { content: string } }[] };
  return j.choices[0]?.message.content ?? "";
}
/** Strip an OUTER ```markdown wrapper only. A bare skill file legitimately ends with the closing fence of its ```yaml skill block. */
const stripFence = (s: string) => {
  const t = s.trim();
  const m = /^```(?:markdown|md)[ \t]*\n([\s\S]*)\n```$/.exec(t);
  return (m ? m[1] : t).trim() + "\n";
};

/** events (already sanitized by the caller too, but we re-sanitize: this is the trust boundary) -> validated SKILL.md */
export async function generateSkill(rawEvents: unknown, opts: { useAi?: boolean } = {}): Promise<{ markdown: string; source: "llm" | "heuristic"; notes: string[] }> {
  const events: RecordedEvent[] = sanitizeEvents(rawEvents);
  const notes: string[] = [];
  if (opts.useAi !== false && hasLLM()) {
    let issues: string[] | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const md = stripFence(await complete(buildGenerationPrompt(events, issues)));
        const r = parseSkill(md);
        if (r.ok) return { markdown: md, source: "llm", notes: [...notes, ...lintSkill(r.skill.body).map(l => "Weak check: " + l.message)] };
        issues = r.issues.map(i => `${i.path}: ${i.message}`);
      } catch (e) { notes.push(`LLM error: ${String(e)}`); break; }
    }
    notes.push("LLM output failed validation; used deterministic generator");
  } else notes.push(opts.useAi === false ? "Built with fixed rules at your request; nothing was sent to an AI service." : "No LLM key (AI_GATEWAY_API_KEY); used deterministic generator");
  const markdown = generateSkillMarkdown(events); const g = parseSkill(markdown);
  if (g.ok) notes.push(...lintSkill(g.skill.body).map(l => "Weak check: " + l.message));
  return { markdown, source: "heuristic", notes };
}

const MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"];
export interface ParamSpec { name: string; type: string; description: string; options?: string[] }

/** "September invoices" -> {month: "September", year: "2026"}; anything unresolved is returned in `missing` for the UI to ask about. */
export async function fillParams(request: string, params: ParamSpec[], today: string): Promise<{ values: Record<string, string>; missing: string[] }> {
  if (hasLLM()) {
    try {
      const out = await complete(`Today is ${today}. Extract parameter values from the user's request.
Parameters: ${JSON.stringify(params)}
Request: ${JSON.stringify(request.slice(0, 500))}
Reply with ONLY a JSON object mapping parameter name -> string value. Omit any parameter you cannot determine; do not guess. For a month/year pair where the year is not stated and could be ambiguous (e.g. the month is in the future), omit the year.`, 400);
      const j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)) as Record<string, unknown>;
      const values: Record<string, string> = {};
      for (const p of params) if (typeof j[p.name] === "string" || typeof j[p.name] === "number") values[p.name] = String(j[p.name]);
      return { values, missing: params.filter(p => !(p.name in values)).map(p => p.name) };
    } catch { /* fall through */ }
  }
  const values: Record<string, string> = {};
  const lower = request.toLowerCase();
  const textual = params.filter(p => p.type === "string");
  for (const p of params) {
    if (p.type === "month") { const m = MONTHS.find(m => lower.includes(m)); if (m) values[p.name] = m[0].toUpperCase() + m.slice(1); }
    if (p.type === "number") { const m = /\b\d+(\.\d+)?\b/.exec(request); if (m) values[p.name] = m[0]; }
    if (p.type === "enum" && p.options) { const o = p.options.find(o => lower.includes(o.toLowerCase())); if (o) values[p.name] = o; }
  }
  if (textual.length === 1) values[textual[0].name] = request.trim();   // single free-text param: the whole request is the value
  return { values, missing: params.filter(p => !(p.name in values)).map(p => p.name) };
}
