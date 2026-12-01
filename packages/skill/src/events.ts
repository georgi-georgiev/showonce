import { z } from "zod";

/** The ONLY shape that may be sent to the LLM. Allowlist; everything else is dropped by `sanitizeEvents`. */
export const RecordedEventSchema = z.object({
  kind: z.enum(["click", "input", "select", "key", "navigate"]),
  url: z.string(),
  ts: z.number(),
  role: z.string().optional(), name: z.string().optional(), text: z.string().optional(),
  section: z.string().optional(), testId: z.string().optional(), css: z.string().optional(), href: z.string().optional(),
  tag: z.string().optional(),
  aka: z.array(z.string()).optional(),
  value: z.string().optional(),
  heading: z.string().optional(),               // main heading of the page a navigate event landed on
});
export type RecordedEvent = z.infer<typeof RecordedEventSchema>;

const clip = (s: string | undefined, n: number) => (s === undefined ? undefined : s.slice(0, n));

/** Reduce a link target to its first path segment: "/works/OL893414W/Dune?x=1#y" -> "/works/", "/about" -> "/about".
 *  Keeps the *kind* of link (stable across inputs) and drops record ids, query strings and fragments (invariants 3 and 7). */
export function hrefPrefix(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let path = raw;
  try { path = new URL(raw, "https://x.invalid").pathname; } catch { return undefined; }
  const segs = path.split("/").filter(Boolean);
  if (!segs.length) return undefined;
  const seg = segs[0].slice(0, 40);
  return segs.length > 1 ? `/${seg}/` : `/${seg}`;
}

/** Strip unknown fields, clip lengths, drop query strings/fragments from URLs that might carry tokens, drop any value that looks secret. */
export function sanitizeEvents(raw: unknown): RecordedEvent[] {
  const arr = z.array(RecordedEventSchema.passthrough()).max(500).parse(raw);
  return arr.map(e => ({
    kind: e.kind, ts: e.ts, tag: clip(e.tag, 20),
    url: safeUrl(e.url),
    role: clip(e.role, 30), name: clip(e.name, 80), text: clip(e.text, 80), section: clip(e.section, 60),
    testId: clip(e.testId, 60), css: clip(e.css, 120), href: hrefPrefix(e.href),
    aka: cleanAka(e.aka, e.name),
    value: e.value && !looksSecret(e.value) ? clip(e.value, 120) : undefined,
    heading: e.heading && !looksSecret(e.heading) ? clip(e.heading, 80) : undefined,
  }));
}
/** Alternate names: at most 4, short, distinct from the main name, none that look like secrets. */
function cleanAka(aka: string[] | undefined, name: string | undefined): string[] | undefined {
  const out = [...new Set((aka ?? []).map(a => a.trim().slice(0, 60)).filter(a => a && a !== name && !looksSecret(a)))].slice(0, 4);
  return out.length ? out : undefined;
}
export function looksSecret(v: string): boolean {
  return /^(sk|pk|ghp|gho|xox[bp]|eyJ)[-_A-Za-z0-9]{12,}/.test(v) || /^[A-Za-z0-9+/_-]{32,}={0,2}$/.test(v) || /\b\d{13,19}\b/.test(v);
}
function safeUrl(u: string): string {
  try { const x = new URL(u); return x.origin + x.pathname + (x.search ? "?" + [...x.searchParams.keys()].map(k => `${k}=…`).join("&") : ""); }
  catch { return ""; }
}

/** Text stored in run history: no query strings or fragments from URLs, no page headings (they can hold names), no secret-looking tokens. */
export function redactForLog(text: string): string {
  return text
    .replace(/https?:\/\/[^\s"”)\]]+/g, m => { try { const x = new URL(m); return x.origin + x.pathname; } catch { return m.split(/[?#]/)[0]; } })
    .replace(/(\?[^\s|)]*)/g, "")                                    // address fragments that are already shortened ("/search?q=…")
    .replace(/ \| [^)\]]*(?=[)\]]|$)/g, "")                         // " | <page heading>"
    .split(/(\s+)/).map(w => (w.length > 11 && looksSecret(w.replace(/[“”"'(),.]/g, "")) ? "•••" : w)).join("");
}
/** Input values stored with a run: secret-looking values are masked, long ones clipped. The owner still sees what they typed for everything else. */
export function redactInputs(inputs: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(inputs).map(([k, v]) => [k, typeof v === "string" ? (looksSecret(v) ? "•••" : v.slice(0, 200)) : v]));
}
