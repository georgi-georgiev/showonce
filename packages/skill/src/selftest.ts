import { readFileSync } from "node:fs";
import { parseSkill, renderTemplate } from "./parse";
import { redactForLog, redactInputs, generateSkillMarkdown, sanitizeEvents, riskOf, hrefPrefix, serializeSkill, lintSkill, moveStep, removeStep, setStep, removeParam, addParam, addStep, addCheck, needsRiskConfirm, parseOrigin, canRemoveOrigin, assertText, anchorAfter } from "./index";

const ex = readFileSync(new URL("../examples/open-library-search.SKILL.md", import.meta.url), "utf8");
if (!parseSkill(ex).ok) throw new Error("example must validate");
const bad = parseSkill(ex.replace('"{{title}}"\n    - ', '"{{nope}}"\n    - ').replace("value: \"{{title}}\"", "value: \"{{nope}}\""));
if (bad.ok) throw new Error("expected validation failure");

// run-history redaction: no query strings, fragments or page headings in stored text; secret-looking input values are masked and long ones clipped
{
  const l = redactForLog('Checkpoint failed: x [expected the address to contain “/wiki/A”] (observed /search?q=…&token=… | Jane Doe’s account)');
  if (l.includes("Jane Doe") || /token=[^…]/.test(l)) throw new Error("log text must not carry headings: " + l);
  const u = redactForLog("opened https://example.com/a/b?email=jane@example.com&k=1#frag");
  if (u !== "opened https://example.com/a/b") throw new Error("URL query and fragment must be removed from log text, got: " + u);
  const i = redactInputs({ title: "Dune", key: "sk-ant-abcdefghijklmnopqrstuvwxyz", long: "some words ".repeat(60), n: 3 });
  if (i.title !== "Dune" || i.key !== "•••" || String(i.long).length !== 200 || i.n !== 3) throw new Error("redactInputs wrong: " + JSON.stringify(i).slice(0, 120));
}

// generator: recorded demo -> valid skill with the value parameterized, never hardcoded
const t = 1;
const events = [
  { kind: "navigate", url: "https://openlibrary.org/", ts: t },
  { kind: "click", url: "https://openlibrary.org/", ts: t, role: "searchbox", name: "Search" },
  { kind: "input", url: "https://openlibrary.org/", ts: t, role: "searchbox", name: "Search", value: "Dune" },
  { kind: "key", url: "https://openlibrary.org/", ts: t, value: "Enter" },
  { kind: "navigate", url: "https://openlibrary.org/search?q=Dune", ts: t },
  { kind: "click", url: "https://openlibrary.org/search?q=Dune", ts: t, role: "link", name: "Dune", section: "Search Results", href: "/works/OL893415W/Dune?edition=key%3A/books/OL1M#x" },
  { kind: "navigate", url: "https://openlibrary.org/works/OL893415W/Dune", ts: t },
] as const;
const md = generateSkillMarkdown(sanitizeEvents(events));
const r = parseSkill(md);
if (!r.ok) { console.error(md, r.issues); process.exit(1); }
const body = r.skill.body;
if (!body.params.some(p => p.name === "search" && p.example === "Dune")) throw new Error("param missing");
if (/Dune/.test(JSON.stringify(body.steps))) throw new Error("recorded value leaked into steps");
if (!body.checkpoints.length) throw new Error("no checkpoints");
const linkStep = body.steps.find(s => s.target?.role === "link");
if (linkStep?.target?.href !== "/works/") throw new Error("href prefix missing from link target");
if (/OL893415W|edition/.test(md)) throw new Error("record id / query from href leaked into skill");
if (hrefPrefix("/a") !== "/a" || hrefPrefix("https://x.org/wiki/Foo?q=1") !== "/wiki/" || hrefPrefix("/") !== undefined || hrefPrefix("#top") !== undefined) throw new Error("hrefPrefix");
if (renderTemplate("{{search}}", { search: "Neuromancer" }) !== "Neuromancer") throw new Error("render");

// sanitizer drops secrets + unknown fields + query values
const s = sanitizeEvents([{ kind: "input", url: "https://x.com/a?token=abc", ts: 1, value: "sk-ant-abcdefghijklmnop", password: "hunter2" }])[0] as any;
if (s.value || s.password || s.url.includes("abc")) throw new Error("sanitizer leak");
if (riskOf({ name: "Delete repository" }) !== "destructive" || riskOf({ name: "Place order" }) !== "payment") throw new Error("risk");
// optional steps: click only, never anchor a checkpoint after one; generator marks field-revealing clicks optional
const optBase = ex.replace("    target: { role: button, name: Search }\n    optional: true", "    target: { role: button, name: Search }");
if (!parseSkill(optBase).ok) throw new Error("example without optional must validate");
if (!parseSkill(ex).ok) throw new Error("optional click must validate");
if (parseSkill(ex.replace("  - id: s3\n    action: type", "  - id: s3\n    optional: true\n    action: type")).ok) throw new Error("optional on a type step must be rejected");
if (parseSkill(ex.replace("after: s4\n    description: Results page", "after: s2\n    description: Results page")).ok) throw new Error("checkpoint after an optional step must be rejected");
const optMd = generateSkillMarkdown(sanitizeEvents([
  { kind: "navigate", url: "https://x.org/", ts: t },
  { kind: "click", url: "https://x.org/", ts: t, role: "link", name: "Search site" },
  { kind: "input", url: "https://x.org/", ts: t, role: "combobox", name: "Query", value: "abc" },
  { kind: "key", url: "https://x.org/", ts: t, value: "Enter" },
]));
const optP = parseSkill(optMd); if (!optP.ok) throw new Error("optional md invalid");
if (!optP.skill.body.steps.some(s => s.action === "click" && s.optional)) throw new Error("click that reveals the next field should be optional");
if (optP.skill.body.steps.filter(s => s.optional).some(s => optP.skill.body.checkpoints.some(c => c.after === s.id))) throw new Error("checkpoint anchored after optional step");
// url_matches patterns may use {{param}}; an unknown name is rejected like anywhere else
if (!parseSkill(ex.replace('pattern: "/works/OL"', 'pattern: "/works/{{title}}"')).ok) throw new Error("templated url_matches must validate");
if (parseSkill(ex.replace('pattern: "/works/OL"', 'pattern: "/works/{{nope}}"')).ok) throw new Error("unknown param in url_matches must be rejected");
// conditional steps: when must name a boolean param; counts as using it; no checkpoint after a conditional step
const whenBase = ex.replace("params:\n", "params:\n  - name: extra\n    type: boolean\n    description: Add the extra\n    required: false\n    example: \"true\"\n")
  .replace("  - id: s2\n    action: click", "  - id: s2\n    when: extra\n    action: click");
if (!parseSkill(whenBase).ok) { console.error(parseSkill(whenBase).issues); throw new Error("when on a boolean param must validate"); }
if (parseSkill(whenBase.replace("when: extra", "when: nope")).ok) throw new Error("when with an unknown param must be rejected");
if (parseSkill(whenBase.replace("type: boolean", "type: string")).ok) throw new Error("when with a non-boolean param must be rejected");
if (parseSkill(whenBase.replace("after: s4\n    description: Results page", "after: s2\n    description: Results page")).ok) throw new Error("checkpoint after a conditional step must be rejected");
// complex example: enum with options, boolean-gated steps, payment-style submit
const pizza = readFileSync(new URL("../examples/pizza-order.SKILL.md", import.meta.url), "utf8");
const pz = parseSkill(pizza); if (!pz.ok) { console.error(pz.issues); throw new Error("pizza example must validate"); }
if (pz.skill.body.steps.filter(s => s.when).length !== 2 || pz.skill.body.steps.find(s => s.id === "s9")?.risk !== "payment") throw new Error("pizza example shape");
if (parseSkill(pizza.replace("    options: [Small, Medium, Large]\n", "")).ok) throw new Error("enum without options must be rejected");
// alternate names: recorded `aka` survive sanitising (deduped, never equal to the name), reach the skill target and validate
{
  const t = Date.now();
  const evs = sanitizeEvents([
    { kind: "navigate", url: "https://x.org/", ts: t },
    { kind: "click", url: "https://x.org/", ts: t, role: "button", name: "Search issues", aka: ["Search issues", "Find", "Find", "ghp_abcdefghijklmnop1234"] },
  ]);
  if (JSON.stringify(evs[1].aka) !== '["Find"]') throw new Error("aka must be deduped, drop the main name and secret-looking strings: " + JSON.stringify(evs[1].aka));
  const akaMd = generateSkillMarkdown(evs); const ap = parseSkill(akaMd);
  if (!ap.ok || JSON.stringify(ap.skill.body.steps.find(x => x.action === "click")?.target?.aka) !== '["Find"]') throw new Error("aka must reach the generated target");
}
// a semantically invalid file still yields a draft (so the guided editor can show it beside its problems); a malformed one does not
{ const bad = parseSkill(ex.replace('pattern: "/works/OL"', 'pattern: "/works/{{nope}}"')); if (bad.ok || !bad.draft) throw new Error("semantic failure must carry a draft"); if (parseSkill("nope").ok === false && (parseSkill("nope") as { draft?: unknown }).draft) throw new Error("malformed file must not carry a draft"); }
// serializeSkill round-trips: parse -> serialize -> parse gives the same data, for every example
for (const text of [ex, pizza]) {
  const a = parseSkill(text); if (!a.ok) throw new Error("roundtrip source invalid");
  const again = parseSkill(serializeSkill(a.skill)); if (!again.ok) { console.error(again.issues); throw new Error("serialized skill must validate"); }
  if (JSON.stringify(again.skill.body) !== JSON.stringify(a.skill.body) || again.skill.frontmatter.description !== a.skill.frontmatter.description) throw new Error("serialize must round-trip");
}
// heading capture: a heading seen after a navigation becomes a check anchored to the causing step, with the typed value parameterised
{
  const t0 = Date.now();
  const evs = sanitizeEvents([
    { kind: "navigate", url: "https://w.org/", ts: t0 },
    { kind: "input", url: "https://w.org/", ts: t0, role: "searchbox", name: "Search", value: "Marie Curie" },
    { kind: "key", url: "https://w.org/", ts: t0, value: "Enter" },
    { kind: "navigate", url: "https://w.org/wiki/Marie_Curie", ts: t0, heading: "Marie Curie" },
    { kind: "navigate", url: "https://w.org/wiki/Other", ts: t0, heading: "Population 1234567" },
  ]);
  const r = parseSkill(generateSkillMarkdown(evs)); if (!r.ok) throw new Error("heading skill invalid: " + JSON.stringify(r.issues));
  const hc = r.skill.body.checkpoints.filter(c => c.assert.kind === "text_visible" && /heading/.test(c.description));
  if (hc.length !== 1 || hc[0].assert.kind !== "text_visible" || !/^\{\{\w+\}\}$/.test(hc[0].assert.text)) throw new Error("heading check must exist once, parameterised: " + JSON.stringify(hc));
  if (r.skill.body.steps.findIndex(s => s.id === hc[0].after) !== r.skill.body.steps.length - 1) throw new Error("heading check must follow the step that caused the navigation");
}
// a heading already shown before the action (a site-wide title) must not become a check
{
  const evs = sanitizeEvents([
    { kind: "navigate", url: "https://w.org/", ts: 1, heading: "Catalog" },
    { kind: "input", url: "https://w.org/", ts: 1, role: "searchbox", name: "Search", value: "Dune" },
    { kind: "key", url: "https://w.org/", ts: 1, value: "Enter" },
    { kind: "navigate", url: "https://w.org/s", ts: 1, heading: "Catalog" },
  ]);
  const r = parseSkill(generateSkillMarkdown(evs)); if (!r.ok) throw new Error("invalid");
  if (r.skill.body.checkpoints.some(c => /heading/.test(c.description))) throw new Error("a heading that was already on the page must not be a check");
}
// lint: advisory findings for checks that cannot fail
{
  const base = parseSkill(ex); if (!base.ok) throw new Error("lint source invalid");
  const b = base.skill.body;
  const weakUrl = lintSkill({ ...b, checkpoints: [{ id: "c1", after: b.steps[b.steps.length - 1].id, description: "x", assert: { kind: "url_matches", pattern: "/wiki" }, timeoutMs: 8000 }] });
  if (!weakUrl.some(l => l.path === "checkpoints.c1")) throw new Error("a one-segment url check must be flagged");
  if (!lintSkill({ ...b, checkpoints: [] }).length) throw new Error("no checks must be flagged");
  const typedStep = b.steps.find(s => s.action === "type" && s.value && /^\{\{\w+\}\}$/.test(s.value));
  if (typedStep) {
    const echo = lintSkill({ ...b, checkpoints: [{ id: "c1", after: b.steps[b.steps.length - 1].id, description: "x", assert: { kind: "text_visible", text: typedStep.value! }, timeoutMs: 8000 }] });
    if (!echo.some(l => /typed/.test(l.message))) throw new Error("a check that only echoes the typed input must be flagged");
  }
  const strong = lintSkill({ ...b, checkpoints: [{ id: "c1", after: b.steps[b.steps.length - 1].id, description: "x", assert: { kind: "text_visible", text: "Search results" }, timeoutMs: 8000 }] });
  if (strong.length) throw new Error("a result-text check on the last step must not be flagged: " + JSON.stringify(strong));
}

// shared edit module: pure, immutable, and always produces something parseSkill accepts
{
  const base = parseSkill(ex); if (!base.ok) throw new Error("edit source invalid");
  const d = { frontmatter: base.skill.frontmatter, instructions: base.skill.instructions, body: base.skill.body };
  const before = JSON.stringify(d);
  const moved = moveStep(d, 1, 1);
  if (JSON.stringify(d) !== before) throw new Error("moveStep must not mutate its input");
  if (moved.body.steps[1].id !== d.body.steps[2].id || moved.body.steps[2].id !== d.body.steps[1].id) throw new Error("moveStep must swap neighbours");
  if (moveStep(d, 0, -1) !== d) throw new Error("moveStep out of bounds must be a no-op");
  const last = d.body.steps[d.body.steps.length - 1];
  const withCheck = addCheck(d, { after: last.id, kind: "text_visible", text: "Search results" });
  const rm = removeStep(withCheck, withCheck.body.steps.length - 1);
  if (rm.removedChecks < 1 || rm.doc.body.checkpoints.some(c => c.after === last.id)) throw new Error("removeStep must remove checks anchored to the step");
  const anchored = setStep(withCheck, withCheck.body.steps.length - 1, { optional: true, when: "x", description: "renamed" });
  const a = anchored.body.steps[anchored.body.steps.length - 1];
  if (a.optional || a.when || a.description !== "renamed") throw new Error("setStep must drop optional/when on an anchored step but keep other edits");
  if (removeParam(d, 0) !== d) throw new Error("removeParam must refuse a used input");
  if (!("error" in addParam(d, { name: "Bad Name", type: "string" }))) throw new Error("addParam must reject a bad name");
  if (!("error" in addParam(d, { name: "title", type: "string" }))) throw new Error("addParam must reject a taken name");
  const ap = addParam(d, { name: "author", type: "string", label: "Author" }); if ("error" in ap) throw new Error(ap.error);
  const built = addStep(addStep(ap.doc, { kind: "click", role: "button", name: "Go" }), { kind: "wait" });
  const round = parseSkill(serializeSkill(addCheck(built, { after: "s1", kind: "url_matches", text: "openlibrary.org/" })));
  if (!round.ok && round.issues.some(i => !/never used/.test(i.message))) throw new Error("edited skill must validate: " + JSON.stringify(round.issues));
  if (!needsRiskConfirm("payment", "none") || needsRiskConfirm("none", "payment")) throw new Error("needsRiskConfirm");
  const po = parseOrigin("example.com"); if (!("origin" in po) || po.origin !== "https://example.com") throw new Error("parseOrigin host");
  if (!("error" in parseOrigin("not a site"))) throw new Error("parseOrigin must reject garbage");
  if (canRemoveOrigin(d.body, d.body.allowedOrigins[0]).ok) throw new Error("the only origin cannot be removed");
  const ai = withCheck.body.steps.length - 1;
  const cleared = setStep(withCheck, ai, { optional: undefined, when: undefined });
  if ("optional" in cleared.body.steps[ai] === false && "optional" in withCheck.body.steps[ai]) throw new Error("setStep must still allow clearing optional/when on an anchored step");
  if (anchorAfter(d.body, "gone") !== d.body.steps.filter(x => !x.optional && !x.when).slice(-1)[0].id) throw new Error("anchorAfter must fall back to the last anchor step when the chosen step is gone or not anchorable");
  const optStep = d.body.steps.find(x => x.optional); if (optStep && anchorAfter(d.body, optStep.id) === optStep.id) throw new Error("anchorAfter must not accept a skippable step");
  const trimmed = parseOrigin("  example.com "); if (!("origin" in trimmed)) throw new Error("parseOrigin must trim");
  if (assertText({ kind: "url_matches", pattern: "/wiki" }) !== "The address contains /wiki") throw new Error("assertText");
}
console.log("skill selftest ok");
console.log(md.split("\n").slice(0, 8).join("\n"));
