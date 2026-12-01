// End-to-end: real Chrome (Chrome for Testing via agent-browser) + the built extension (extension/dist) + the local web app.
// Logs in through the side panel, RECORDS one Wikipedia search, saves the generated skill, then RUNS it with two inputs that were
// never recorded. Page actions use agent-browser (trusted CDP input); the panel's buttons are pressed over CDP.
// Needs: web dev server on :3001 (pnpm dev), `pnpm build:ext`, network, a display (headed Chrome), and `npx agent-browser install` once.
// Run: pnpm --filter web test:e2e      (writes a throwaway user + skill to the dev DB and removes them afterwards)
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { call } from "@orpc/server";
import { db } from "../src/server/db";
import { router } from "../src/server/router";

const AB_VERSION = "0.45.0";
const SERVER = process.env.E2E_SERVER ?? "http://localhost:3001";
const DIST = resolve(import.meta.dirname, "../../extension/dist");
const RECORD_QUERY = "Adolf Hitler";
const RUN_QUERIES = (process.env.E2E_RUN_QUERIES ?? "Sam Altman|Marie Curie").split("|");   // titles that were NOT recorded
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const log = (m: string) => console.log(`  ${m}`);
const fail = (m: string): never => { throw new Error(`FAIL: ${m}`); };

const ab = (...args: string[]) => { try { return execFileSync("npx", ["-y", `agent-browser@${AB_VERSION}`, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 }).trim(); } catch (e) { return `ERR ${(e as { stdout?: string; stderr?: string }).stderr ?? e}`; } };
// Chrome derives an unpacked extension's id from its absolute path: sha256 -> first 32 hex digits -> a..p
const extId = [...createHash("sha256").update(DIST).digest("hex").slice(0, 32)].map(x => String.fromCharCode(97 + parseInt(x, 16))).join("");
const cdpPort = () => new URL(ab("get", "cdp-url").split("\n").pop()!).port;
const targets = async () => (await (await fetch(`http://127.0.0.1:${cdpPort()}/json/list`)).json()) as { id: string; type: string; url: string; webSocketDebuggerUrl: string }[];
async function panelEval<T = unknown>(expr: string): Promise<T> {
  const t = (await targets()).find(x => x.type === "page" && x.url.includes("/sidepanel.html")) ?? fail("side panel tab not found");
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r));
  const res = await new Promise<{ result?: { result?: { value?: T } } }>(r => { ws.onmessage = m => { const j = JSON.parse(String(m.data)); if (j.id === 1) r(j); }; ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: `(()=>{${expr}})()`, returnByValue: true } })); });
  ws.close(); return res.result?.result?.value as T;
}
/** Optional screenshot of the panel at phone-ish width (E2E_SHOT=<dir>) for visual review. */
async function panelShot(name: string, width = 400, height = 900) {
  const dir = process.env.E2E_SHOT; if (!dir) return;
  const t = (await targets()).find(x => x.type === "page" && x.url.includes("/sidepanel.html")) ?? fail("side panel tab not found");
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r));
  let n = 0; const send = (method: string, params: object = {}) => new Promise<any>(r => { const id = ++n; const h = (m: MessageEvent) => { const j = JSON.parse(String(m.data)); if (j.id === id) { ws.removeEventListener("message", h); r(j); } }; ws.addEventListener("message", h); ws.send(JSON.stringify({ id, method, params })); });
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await sleep(300);
  const ov = await send("Runtime.evaluate", { returnByValue: true, expression: `(() => { const cw = document.documentElement.clientWidth; const bad = [...document.querySelectorAll('main *')].filter(e => e.getBoundingClientRect().right > cw + 1).slice(0, 8).map(e => e.tagName + '.' + e.className + '[' + (e.dataset.rv || e.dataset.act || e.id || '') + '] ' + Math.round(e.getBoundingClientRect().right) + ' w=' + Math.round(e.getBoundingClientRect().width)); const r = (q) => { const e = document.querySelector(q); const b = e && e.getBoundingClientRect(); return b ? Math.round(b.left) + '-' + Math.round(b.right) : null; }; return JSON.stringify({ cw, iw: innerWidth, sw: document.documentElement.scrollWidth, main: r('main'), p: r('main p'), input: r('#rv-name'), bad }); })()` });
  log(`  overflow check: ${ov.result?.result?.value}`);
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
  await send("Emulation.clearDeviceMetricsOverride"); ws.close();
  const { mkdirSync, writeFileSync } = await import("node:fs"); mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${name}.png`, Buffer.from(shot.result.data, "base64")); log(`  screenshot: ${dir}/${name}.png`);
}
const panelText = () => panelEval<string>("return document.body.innerText");
const panelClick = (sel: string) => panelEval(`const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; e.click(); return true`);
const panelTab = (name: string) => panelEval(`[...document.querySelectorAll('nav button')].find(b=>b.textContent.trim()===${JSON.stringify(name)})?.click(); return 1`);
async function until<T>(what: string, fn: () => Promise<T | false | undefined | null | "">, ms = 45000): Promise<T> {
  const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v as T; await sleep(500); }
  return fail(`timed out waiting for ${what}`);
}
const activatePage = async (prefix: string) => { const t = (await targets()).find(x => x.type === "page" && x.url.startsWith(prefix)) ?? fail(`no page ${prefix}`); await fetch(`http://127.0.0.1:${cdpPort()}/json/activate/${t.id}`); };
const refFor = (pattern: RegExp) => { const line = ab("snapshot", "-i").split("\n").find(l => pattern.test(l)); return line ? `@${/\[ref=(e\d+)\]/.exec(line)?.[1]}` : null; };

const email = `e2e-${Date.now()}@showonce.test`, password = `E2e-${randomBytes(9).toString("hex")}`;
let failed = false;
try {
  console.log("e2e: extension record + run");
  if (!existsSync(`${DIST}/manifest.json`)) fail("extension/dist missing: run `pnpm build:ext`");
  if (!(await fetch(SERVER).then(r => r.ok, () => false))) fail(`web app not reachable at ${SERVER}: run \`pnpm dev\``);
  const reg = await call(router.auth.register, { email, password }, { context: { userId: null } });
  log(`throwaway user ${email}`);

  ab("close");
  const opened = ab("--headed", "--extension", DIST, "open", "https://en.wikipedia.org/wiki/Main_Page");
  if (opened.startsWith("ERR")) fail(`could not launch Chrome: ${opened.slice(0, 200)}`);
  ab("tab", "new", `chrome-extension://${extId}/sidepanel.html`);
  await until("side panel to load", async () => (await panelText()).includes("Sign in"));
  await activatePage("https://en.wikipedia.org");                       // Record/Run act on the active tab, so keep the page active, not the panel

  // sign in through the panel (the extension's own login flow)
  await panelEval(`document.querySelector('#email').value=${JSON.stringify(email)}; document.querySelector('#pw').value=${JSON.stringify(password)}; document.querySelector('[data-act=login]').click(); return 1`);
  await until("panel login", async () => (await panelText()).includes(email));
  log("signed in via the side panel");

  // RECORD: click search box, type, Enter
  await panelTab("Record"); await panelClick("[data-act=rec-start]");
  await until("recording to start", async () => (await panelText()).includes("Recording"));
  ab("tab", "t1");
  const box = await until("search box in page", async () => refFor(/searchbox "Search Wikipedia/));
  ab("click", box); await sleep(400); ab("keyboard", "type", RECORD_QUERY); ab("press", "Enter");
  await until("results/article page", async () => /\/wiki\/Adolf_Hitler|search=/.test(ab("get", "url")));
  await sleep(1200);     // let onCompleted note the page heading
  ab("eval", "document.activeElement && document.activeElement.blur(); 1"); ab("press", "Enter"); await sleep(500);   // Enter with nothing focused (body) must not be recorded
  await panelEval("chrome.storage.session.get('rec').then(x => { window.__rec = JSON.stringify((x.rec?.events ?? []).filter(e => e.kind === 'navigate').map(e => e.heading ?? null)); }); return 1");
  await sleep(500);
  const recorded = await panelEval<string>("return window.__rec ?? '[]'");
  log(`  headings noted on navigations: ${recorded}`);
  if (!/"[^"]+"/.test(recorded)) fail("recorder noted no page heading on any navigation");
  // the committed value and the Enter key are emitted in the same tick: both must survive (regression: concurrent storage writes lost the value)
  await panelEval("chrome.storage.session.get('rec').then(x => { window.__kinds = JSON.stringify((x.rec?.events ?? []).map(e => e.kind + (e.kind === 'input' ? '=' + e.value : ''))); }); return 1");
  await sleep(300);
  const kinds = JSON.parse(await panelEval<string>("return window.__kinds ?? '[]'")) as string[];
  if (kinds.filter(k => k === "key").length !== 1) fail(`Enter with nothing focused must not be recorded, got ${JSON.stringify(kinds)}`);
  const iIn = kinds.findIndex(k => k === `input=${RECORD_QUERY}`), iKey = kinds.indexOf("key");
  if (iIn < 0 || iKey < 0 || iIn > iKey) fail(`typed value must be recorded before Enter, got ${JSON.stringify(kinds)}`);
  // first generation fails (network down): the panel must say so in plain words and offer Try again
  await panelEval("const f = window.fetch; window.fetch = (u, ...a) => /generate/.test(String(u?.url ?? u)) && !window.__failedOnce ? (window.__failedOnce = 1, Promise.reject(new Error('Network down'))) : f(u, ...a); return 1");
  await panelClick("[data-act=rec-stop]");
  // nothing is sent before the person has seen what would be: the typed value is listed, AI is a visible choice
  const outTxt = await until("the what-will-be-sent screen", async () => { const t = await panelText(); return t.includes("Before the skill is built") ? t : false; });
  if (!outTxt.includes(`Typed “${RECORD_QUERY}”`)) fail(`the typed value must be listed before sending, got: ${outTxt.slice(0, 400)}`);
  if (!(await panelEval<boolean>("return !!document.querySelector('#useai')"))) fail("no AI on/off choice before generation");
  await panelClick("[data-act=rec-build]");
  const failedText = await until("generation failure screen", async () => { const t = await panelText(); return t.includes("Couldn't build a skill") ? t : false; }, 30000);
  if (/Missing --- frontmatter/.test(failedText) || !(await panelEval<boolean>("return !!document.querySelector('[data-act=rv-retry]')"))) fail("a failed generation needs plain words and a Try again button");
  log("  failed generation shows a message and Try again");
  await panelClick("[data-act=rv-retry]");
  const draft = await until("generated skill to be reviewable", async () => (await panelEval<boolean>("return document.querySelectorAll('[data-step]').length > 0")) ? await panelText() : false, 90000);
  if (/Missing --- frontmatter/.test(draft)) fail("review shows a validation error that is only a placeholder");
  if (await panelEval<boolean>("const t=document.querySelector('#md'); return !!t && (t.closest('details')?.open ?? true)")) fail("raw markdown should be hidden under Advanced");
  const markdown = await panelEval<string>("return document.querySelector('#md')?.value ?? ''");
  if (!/\{\{\w+\}\}/.test(markdown)) fail("generated skill has no {{param}}");
  const stepsPart = markdown.split("steps:")[1] ?? "";
  if (stepsPart.includes(RECORD_QUERY)) fail("recorded value is hardcoded in the steps");
  log(`recorded and generated a valid skill (${/Written by AI/.test(draft) ? "llm" : "heuristic"})`);
  log(`  checks in the draft: ${(markdown.split("checkpoints:")[1] ?? "").match(/description: .*/g)?.join(" | ") ?? "none"}`);
  await panelShot("review-top");
  // edit in the guided review like a user would: rename the first step, relabel the first input
  await panelEval(`const d=document.querySelector('[data-rv=step-desc][data-i="0"]'); d.value='Edited in review'; d.dispatchEvent(new Event('input',{bubbles:true})); const l=document.querySelector('[data-rv=param-label][data-i="0"]'); l.value='Edited label'; l.dispatchEvent(new Event('input',{bubbles:true})); return 1`);
  if (!(await panelText()).includes("Not tested yet")) fail("review should say it is not tested yet");
  // typing must update the form live (no re-render on every keystroke): Add input turns on, bad names explain themselves
  const type = (sel: string, v: string) => panelEval(`const e=document.querySelector(${JSON.stringify(sel)}); e.value=${JSON.stringify(v)}; e.dispatchEvent(new Event('input',{bubbles:true})); return 1`);
  await type("[data-rv='p:name']", "Bad Name");
  if (!(await panelEval<boolean>("return document.querySelector('#rv-perr').textContent.includes('lowercase') && document.querySelector('[data-act=rv-add-input]').disabled"))) fail("a bad input name should explain itself and keep Add input off");
  await type("[data-rv='p:name']", "city");
  if (await panelEval<boolean>("return document.querySelector('[data-act=rv-add-input]').disabled")) fail("Add input should turn on once the name is valid");
  await panelClick("[data-act=rv-add-input]");
  if (!(await panelEval<boolean>("return !!document.querySelector('[data-param-row=city]')"))) fail("added input missing from the review");
  await panelClick("[data-param-row=city] [data-act=rv-del-param]");
  if (await panelEval<boolean>("return !!document.querySelector('[data-param-row=city]')")) fail("an unused input should be removable");
  // an edit that breaks the skill shows its problem on that item, and Test/Save go off until it is fixed
  const origCheck = await panelEval<string>("return document.querySelector('[data-rv=check-value][data-i=\"0\"]').value");
  await type("[data-rv=check-value][data-i='0']", "{{nope}}");
  if (!(await panelEval<boolean>("return document.querySelector('[data-iss^=checkpoints] .err, [data-iss^=checkpoints] [data-issue=error]') !== null && document.querySelector('[data-act=test]').disabled"))) fail("a broken check should show its error on the item and disable Test it");
  await type("[data-rv=check-value][data-i='0']", origCheck);
  if (await panelEval<boolean>("return document.querySelector('[data-act=test]').disabled")) fail("fixing the check should turn Test it back on");
  // Advanced text is never applied silently: changes hold Test/Save until applied or reverted
  await panelEval("document.querySelector('details.adv').open = true; return 1");
  await type("#md", "not a skill");
  if (!(await panelEval<boolean>("return !document.querySelector('#rv-textbar').hidden && document.querySelector('[data-act=save]').disabled"))) fail("unapplied Advanced text should hold Test it and Save");
  await panelClick("[data-act=rv-revert-text]");
  if (await panelEval<boolean>("return document.querySelector('[data-act=save]').disabled")) fail("reverting the text should turn Save back on");
  // Test it on a draft with a risky step: the runner must stop for confirmation (declining clicks nothing and is not a failure), and confirming lets it finish
  await panelEval("window.confirm = () => true; return 1");
  const setRisk = (i: number, v: string) => panelEval(`const e=document.querySelector('[data-rvs=risk][data-i="${i}"]'); e.value=${JSON.stringify(v)}; e.dispatchEvent(new Event('change',{bubbles:true})); return 1`);
  const riskyIdx = await panelEval<number>("return [...document.querySelectorAll('[data-step]')].findIndex(li => /click/i.test(li.querySelector('.pill')?.textContent ?? ''))");
  if (riskyIdx < 0) fail("draft has no click step to mark risky");
  await setRisk(riskyIdx, "payment");
  ab("tab", "t1"); await activatePage("https://en.wikipedia.org");
  await panelClick("[data-act=test]");
  await until("confirmation gate in Test it", async () => (await panelText()).includes("Confirm payment action"), 60000);
  await panelClick("[data-act=confirm-no]");
  await until("paused after declining", async () => (await panelText()).includes("Declined"), 30000);
  await panelClick("[data-act=abort]");
  await until("way back to the draft", async () => panelClick("[data-act=back-to-draft]"), 30000);
  const stopped = await until("declined test message", async () => { const t = await panelText(); return t.includes("Test stopped") ? t : false; }, 15000);
  if (/Test failed/.test(stopped) || !stopped.includes(`you declined step ${riskyIdx + 1}`)) fail(`declining should read as stopped, not failed:\n${stopped.slice(0, 400)}`);
  log("  declining a risky step in Test it: stopped, nothing clicked, not reported as a failure");
  ab("tab", "t1"); await activatePage("https://en.wikipedia.org");
  await panelClick("[data-act=test]");
  await until("confirmation gate again", async () => (await panelText()).includes("Confirm payment action"), 60000);
  await panelClick("[data-act=confirm-yes]");
  await until("confirmed test to finish", async () => { const t = await panelText(); return /\bsucceeded\b|\bfailed\b|Paused/.test(t) ? t : false; }, 90000);
  await until("way back to the draft", async () => panelClick("[data-act=back-to-draft]"), 30000);
  if (!(await panelText()).includes("Test passed")) fail("confirming the risky step should let the test pass");
  log("  confirming a risky step in Test it: passed");
  await setRisk(riskyIdx, "none");                                       // the saved skill must not keep the test-only risk mark
  // "Test it" on the unsaved draft: dry run with the recorded examples, must succeed and leave no run behind
  ab("tab", "t1"); await activatePage("https://en.wikipedia.org");
  if (!(await panelClick("[data-act=test]"))) fail("draft has no Test it button");
  const tested = await until("draft test to finish", async () => { const t = await panelText(); return /\bsucceeded\b|\bfailed\b|Paused|Confirm /.test(t) ? t : false; }, 90000);
  if (!/\bsucceeded\b/.test(tested)) fail(`Test it on the draft did not succeed:\n${tested.slice(0, 600)}`);
  if (/Repairs|Save repaired/i.test(tested)) fail("dry run offered a repairs card");
  log("  Test it on the draft: succeeded");
  if (!(await panelClick("[data-act=back-to-draft]"))) fail("no way back to the draft after Test it");
  await until("draft after test", async () => (await panelEval<boolean>("return !!document.querySelector('[data-act=save]')")) || false);
  const marks = await panelEval<string>("return JSON.stringify({ok: document.querySelectorAll('.mark.ok').length, bad: document.querySelectorAll('.mark.failed').length, steps: document.querySelectorAll('[data-step]').length})");
  const mk = JSON.parse(marks) as { ok: number; bad: number; steps: number };
  if (mk.bad || !mk.ok) fail(`per-step marks after Test it look wrong: ${marks}`);
  log(`  step marks after the test: ${marks}`);
  if (!(await panelText()).includes("Test passed")) fail("review should say the test passed");
  await panelShot("review-tested");
  await panelClick("[data-act=save]");
  await until("skill in library",async () => { await panelTab("Library"); return (await panelEval<string>("return document.querySelector('.card b')?.textContent ?? ''")); });

  const saved = await db.skillVersion.findFirst({ where: { skill: { ownerId: reg.user.id } }, orderBy: { createdAt: "desc" } });
  if (!saved?.markdown.includes("Edited in review") || !saved.markdown.includes("Edited label")) fail("edits made in the panel review were not saved");
  log("  edits made in the panel review were saved");

  // "Check": runs the saved skill with its example values
  ab("tab", "t1"); ab("open", "https://en.wikipedia.org/wiki/Special:Random"); await sleep(1500); await activatePage("https://en.wikipedia.org");
  await panelTab("Library"); await until("check button", async () => panelClick("[data-act=check]"));
  const checked = await until("check to finish", async () => { const t = await panelText(); return /\bsucceeded\b|\bfailed\b|Paused|Confirm /.test(t) ? t : false; }, 90000);
  if (!/\bsucceeded\b/.test(checked)) fail(`Check did not succeed:\n${checked.slice(0, 600)}`);
  log("  Check on the saved skill: succeeded");
  await panelTab("Library");

  // RUN twice with inputs that were never recorded
  for (const q of RUN_QUERIES) {
    ab("tab", "t1"); ab("open", "https://en.wikipedia.org/wiki/Special:Random"); await sleep(1500); await activatePage("https://en.wikipedia.org");
    await panelTab("Library"); await until("pick button", async () => panelClick("[data-act=pick]"));
    await until("run form", async () => panelEval<boolean>("return !!document.querySelector('[data-param]')"));
    await panelEval(`const p=document.querySelector('[data-param]'); p.value=${JSON.stringify(q)}; p.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('[data-act=start]').click(); return 1`);
    const text = await until(`run for "${q}" to finish`, async () => { const t = await panelText(); return /\bsucceeded\b|\bfailed\b|Paused|Confirm /.test(t) ? t : false; }, 90000);
    if (!/\bsucceeded\b/.test(text)) fail(`run for "${q}" did not succeed:\n${text.slice(0, 600)}`);
    ab("tab", "t1"); const url = decodeURIComponent(ab("get", "url"));
    if (!url.replace(/_/g, " ").toLowerCase().includes(q.toLowerCase())) fail(`run for "${q}" ended on ${url}`);
    log(`ran with unseen input "${q}" -> ${url}`);
    await panelTab("Library");
  }
  // SECOND SCENARIO: a many-step, many-parameter form (no LLM involved). Covers: enum + boolean params, boolean-gated steps (skip),
  // the confirmation gate on a payment-style submit, trusted clicks on radios/checkboxes, and the values the site actually received.
  console.log("e2e: complex form (httpbin pizza order)");
  const pizzaMd = readFileSync(resolve(import.meta.dirname, "../../packages/skill/examples/pizza-order.SKILL.md"), "utf8");
  await call(router.skills.saveVersion, { markdown: pizzaMd }, { context: { userId: reg.user.id } });
  const orders = [
    { v: { customer_name: "Ada Lovelace", telephone: "5550101", email: "ada@example.com", pizza_size: "Medium", extra_cheese: true, mushroom: true, delivery_instructions: "Ring the bell twice" },
      expect: { custname: "Ada Lovelace", size: "medium", topping: ["cheese", "mushroom"], comments: "Ring the bell twice" }, skipped: false },
    { v: { customer_name: "Grace Hopper", telephone: "5550199", email: "grace@example.com", pizza_size: "Large", extra_cheese: false, mushroom: true, delivery_instructions: "Leave at the door" },
      expect: { custname: "Grace Hopper", size: "large", topping: "mushroom", comments: "Leave at the door" }, skipped: true },
  ];
  for (const o of orders) {
    ab("tab", "t1"); ab("open", "https://httpbin.org/forms/post"); await sleep(1500); await activatePage("https://httpbin.org");
    await panelTab("Library"); await panelEval(`const b=[...document.querySelectorAll('.card')].find(c=>c.querySelector('b').textContent==='httpbin-pizza-order'); b?.querySelector('[data-act=pick]').click(); return 1`);
    await until("order form", async () => panelEval<boolean>("return !!document.querySelector('[data-param=pizza_size]')"));
    const kind = await panelEval<string>("return document.querySelector('[data-param=pizza_size]').tagName"); if (kind !== "SELECT") fail(`enum parameter should render as a dropdown, got ${kind}`);
    await panelEval(`const v=${JSON.stringify(o.v)}; for(const el of document.querySelectorAll('[data-param]')){const k=el.dataset.param; if(!(k in v)) continue; if(el.type==='checkbox') el.checked=!!v[k]; else el.value=v[k]; el.dispatchEvent(new Event('input',{bubbles:true}));} document.querySelector('[data-act=start]').click(); return 1`);
    await until("confirmation gate for the submit", async () => (await panelText()).includes("Confirm payment action"), 90000);
    await panelClick("[data-act=confirm-yes]");
    const text = await until(`order for ${o.v.customer_name} to finish`, async () => { const t = await panelText(); return /\bsucceeded\b|\bfailed\b|Paused/.test(t) ? t : false; }, 90000);
    if (!/\bsucceeded\b/.test(text)) fail(`order for ${o.v.customer_name} did not succeed:\n${text.slice(0, 700)}`);
    if (o.skipped !== text.includes("Skipped: extra_cheese is off")) fail(`extra_cheese skip mismatch for ${o.v.customer_name}`);
    ab("tab", "t1");
    const form = JSON.parse(JSON.parse(ab("eval", "JSON.stringify(JSON.parse(document.body.innerText).form)")));
    for (const [k, want] of Object.entries(o.expect)) if (JSON.stringify(form[k]) !== JSON.stringify(want)) fail(`site received ${k}=${JSON.stringify(form[k])}, wanted ${JSON.stringify(want)}`);
    log(`order for ${o.v.customer_name}: site received ${JSON.stringify({ size: form.size, topping: form.topping })}`);
    await panelTab("Library");
  }
  console.log("e2e extension test ok");
} catch (e) {
  failed = true; console.error(String((e as Error).message ?? e));
} finally {
  ab("close");
  const u = await db.user.findUnique({ where: { email } });
  if (u) {
    const skills = await db.skill.findMany({ where: { ownerId: u.id }, select: { id: true } });
    await db.run.deleteMany({ where: { OR: [{ userId: u.id }, { version: { skillId: { in: skills.map(s => s.id) } } }] } });
    await db.skill.deleteMany({ where: { ownerId: u.id } }); await db.session.deleteMany({ where: { userId: u.id } }); await db.user.delete({ where: { id: u.id } });
  }
  await db.$disconnect();
  if (failed) process.exit(1);
}
