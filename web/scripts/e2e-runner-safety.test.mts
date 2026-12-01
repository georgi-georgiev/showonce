// Runner safety suite: risk gates on every kind of action, approval bound to what was shown, Retry never repeating a dispatched action,
// and one run at a time with a Stop that always wins. Local fixture site, real Chrome, built extension. Run: pnpm --filter web test:safety
// Needs: pnpm dev, pnpm build:ext, a display, agent-browser installed.
// (Reuses the harness of e2e-extension.test.mts: keep them in step.)

import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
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
async function panelAsync<T = unknown>(body: string): Promise<T> {
  const t = (await targets()).find(x => x.type === "page" && x.url.includes("/sidepanel.html")) ?? fail("side panel tab not found");
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => (ws.onopen = r));
  const res = await new Promise<{ result?: { result?: { value?: T } } }>(r => { ws.onmessage = m => { const j = JSON.parse(String(m.data)); if (j.id === 1) r(j); }; ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: `(async()=>{${body}})()`, returnByValue: true, awaitPromise: true } })); });
  ws.close(); return res.result?.result?.value as T;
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
  console.log("e2e: runner safety");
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
  await panelEval(`document.querySelector('#email').value=${JSON.stringify(email)}; document.querySelector('#pw').value=${JSON.stringify(password)}; document.querySelector('[data-act=login]').click(); return 1`);
  await until("panel login", async () => (await panelText()).includes(email));

  // ---- fixture site: every route counts what it received, so "did the action happen" is a fact, not a guess ----
  const hits: Record<string, number> = {};
  const site = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    if (u.pathname.startsWith("/hit/")) { const k = u.pathname.slice(5); hits[k] = (hits[k] ?? 0) + 1; res.end("ok"); return; }
    res.setHeader("content-type", "text/html");
    const send = (h: string) => res.end(`<!doctype html><meta charset="utf-8"><title>Fixture</title><h1>Fixture</h1>${h}`);
    if (u.pathname === "/enter") return send(`<form id="f"><label for="a">Note</label> <input id="a" autocomplete="off"> <button type="submit">Delete account</button></form><p id="out"></p>
<script>f.addEventListener("submit", e => { e.preventDefault(); fetch("/hit/enter", { method: "POST" }); out.textContent = "sent"; });</script>`);
    if (u.pathname === "/typed") return send(`<label for="r">Reason</label> <input id="r" autocomplete="off">`);
    if (u.pathname === "/retry") return send(`<button id="b">Go</button><p id="out"></p><script>b.onclick = () => { fetch("/hit/retry", { method: "POST" }); setTimeout(() => { out.textContent = "All done"; }, 4000); };</script>`);
    if (u.pathname === "/swap") return send(`<button id="b">Remove draft</button><script>setTimeout(() => { b.textContent = "Remove all drafts"; }, 3500); b.onclick = () => fetch("/hit/swap", { method: "POST" });</script>`);
    if (u.pathname === "/many") return send(`<a href="/x1">Item</a> <a href="/x2">Item</a>`);
    if (u.pathname === "/size") return send(`<label for="s">Size</label> <select id="s"><option value="">Choose</option><option value="l">Large</option><option value="xl">Extra Large</option></select>`);
    send("");
  });
  await new Promise<void>(r => site.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
  const md = (name: string, steps: string, checks = "") => `---
name: ${name}
description: Runner safety fixture.
---

# ${name}

\`\`\`yaml skill
version: 1
allowedOrigins: ["${origin}"]
params: []
steps:
${steps}
checkpoints:${checks || " []"}
\`\`\`
`;
  const save = async (name: string, steps: string, checks = "") => (await call(router.skills.saveVersion, { markdown: md(name, steps, checks) }, { context: { userId: reg.user.id } })).versionId;
  const ids = {
    enter: await save("safe-enter", `  - { id: s1, action: click, description: Focus the note, target: { role: textbox, name: Note } }\n  - { id: s2, action: press, description: Submit with Enter, value: Enter }`),
    typed: await save("safe-typed", `  - { id: s1, action: type, description: Type the reason, target: { role: textbox, name: Reason }, value: "wipe everything", risk: destructive }`),
    retry: await save("safe-retry", `  - { id: s1, action: click, description: Press Go, target: { role: button, name: Go } }`, `\n  - { id: c1, after: s1, description: Done is shown, assert: { kind: text_visible, text: "All done" }, timeoutMs: 1500 }`),
    nth: await save("safe-nth", `  - { id: s1, action: click, description: Open the fourth item, target: { role: link, name: Item, nth: 3 } }`),
    size: await save("safe-size", `  - { id: s1, action: select, description: Pick a size, target: { role: combobox, name: Size }, value: "Larg" }`),
    swap: await save("safe-swap", `  - { id: s1, action: click, description: Remove the draft, target: { role: button, name: Remove }, risk: destructive }`),
  };
  await panelEval("chrome.storage.local.set({ watch: false }); return 1");
  const msg = (m: object) => panelAsync<{ ok?: boolean; error?: string }>(`return await chrome.runtime.sendMessage(${JSON.stringify(m)})`);
  const startRun = (id: string) => msg({ t: "run:start", versionId: id, values: {} });
  const open = async (path: string) => { ab("tab", "t1"); ab("open", `${origin}${path}`); await sleep(800); await activatePage(origin); };
  const statusOf = async () => (await panelAsync<{ run: { status: string; message?: string } }>(`return await chrome.runtime.sendMessage({ t: "run:state" })`)).run;
  const waitStatus = (what: string, re: RegExp, ms = 30000) => until(what, async () => { const s = await statusOf(); return re.test(s.status) ? s : false; }, ms);
  const reset = async () => { await msg({ t: "run:stop" }); await sleep(400); };

  const want = (n: number) => !process.env.SAFETY_ONLY || process.env.SAFETY_ONLY === String(n);   // SAFETY_ONLY=3 runs one scenario
  // 1. Enter submits a form whose button says "Delete account": the runner must ask first, and declining must not submit
  if (want(1)) {
  await open("/enter");
  if (!(await startRun(ids.enter)).ok) fail("could not start the Enter run");
  await waitStatus("confirmation before Enter", /awaiting_confirmation/);
  if (hits.enter) fail("the form was submitted before the person confirmed");
  await msg({ t: "run:confirm", ok: false });
  await waitStatus("declined Enter run to end", /failed|paused|stopped|succeeded/);
  if (hits.enter) fail("declining did not stop the Enter submission");
  log("press Enter on a form with a destructive submit button: asked first, declined, nothing sent");
  await reset();
  }

  // 2. declared risk on a type step is honoured too
  if (want(2)) {
  await open("/typed");
  if (!(await startRun(ids.typed)).ok) fail("could not start the typed run");
  await waitStatus("confirmation before typing", /awaiting_confirmation/);
  if (ab("eval", "document.getElementById('r').value") !== '""') fail("text was typed before the person confirmed");
  await msg({ t: "run:confirm", ok: false });
  await waitStatus("declined typed run to end", /failed|paused|stopped|succeeded/);
  log("declared risk on a type step: asked first, nothing typed");
  await reset();
  }

  // 3. the approval is for what was shown: if the button changed while the confirmation was open, it must not be clicked
  if (want(3)) {
  await open("/swap");
  if (!(await startRun(ids.swap)).ok) fail("could not start the swap run");
  await waitStatus("confirmation for the draft", /awaiting_confirmation/);
  await sleep(4000);                                                        // the page now says "Remove all drafts"
  await msg({ t: "run:confirm", ok: true });
  const swapped = await waitStatus("pause after the page changed", /paused|failed|succeeded/);
  if (hits.swap) fail(`a different button was clicked after approval (${swapped.status}: ${swapped.message})`);
  if (!/changed/i.test(swapped.message ?? "")) fail(`expected a "page changed" pause, got: ${swapped.message}`);
  log("approval is bound to the button shown: page changed while waiting, nothing clicked");
  await reset();
  }

  // 4. a failed check after a dispatched click must not click again on Retry
  if (want(4)) {
  await open("/retry");
  if (!(await startRun(ids.retry)).ok) fail("could not start the retry run");
  const paused = await waitStatus("failed check", /paused/, 40000);
  if (hits.retry !== 1) fail(`expected exactly one click, got ${hits.retry}`);
  await until("Check again offered", async () => (await panelText()).includes("Check again"));
  await sleep(3500);                                                        // "All done" is shown by now
  await panelClick("[data-act=retry]");
  await waitStatus("run to succeed after checking again", /succeeded/);
  if (hits.retry !== 1) fail(`Check again repeated the click (${hits.retry} clicks); message was: ${paused.message}`);
  log("failed check after a dispatched click: Check again re-verifies, the click happened once");
  await reset();
  }

  // 5. one run at a time: two starts at once yield exactly one run; Stop during startup wins
  if (want(5)) {
  await open("/retry");
  hits.retry = 0;
  const both = await panelAsync<{ ok?: boolean }[]>(`return await Promise.all([1, 2].map(() => chrome.runtime.sendMessage({ t: "run:start", versionId: ${JSON.stringify(ids.retry)}, values: {} })))`);
  if (both.filter(r => r.ok).length !== 1) fail(`two simultaneous starts must yield one run, got ${JSON.stringify(both)}`);
  await waitStatus("the single run to pause", /paused|succeeded|failed/, 40000);
  if (hits.retry !== 1) fail(`two starts clicked ${hits.retry} times`);
  await reset();
  hits.retry = 0; await open("/retry");
  const raced = await panelAsync<{ ok?: boolean }>(`const s = chrome.runtime.sendMessage({ t: "run:start", versionId: ${JSON.stringify(ids.retry)}, values: {} }); await new Promise(r => setTimeout(r, 0)); await chrome.runtime.sendMessage({ t: "run:stop" }); return await s`);
  await sleep(2500);
  const after = await statusOf();
  if (hits.retry) fail(`Stop during startup was ignored: the page was clicked ${hits.retry} time(s) (start ${JSON.stringify(raced)}, status ${after.status})`);
  log("two simultaneous starts: one run; Stop during startup wins");
  }
  // 6. a recorded "the 4th match" that no longer exists pauses with a reason (it used to crash the resolver)
  if (want(6)) {
    await open("/many");
    if (!(await startRun(ids.nth)).ok) fail("could not start the nth run");
    const st = await waitStatus("pause for the missing 4th match", /paused|failed|succeeded/);
    if (st.status !== "paused" || !/only 2/.test(st.message ?? "")) fail(`expected a pause saying only 2 match, got ${st.status}: ${st.message}`);
    log("recorded match #4 of 2: paused with a reason");
    await reset();
  }
  // 7. a partial option label that fits two options is never resolved by taking the first
  if (want(7)) {
    await open("/size");
    if (!(await startRun(ids.size)).ok) fail("could not start the size run");
    const st = await waitStatus("pause for the ambiguous option", /paused|failed|succeeded/);
    if (st.status !== "paused" || !/2 options match/.test(st.message ?? "")) fail(`expected an ambiguity pause, got ${st.status}: ${st.message}`);
    if (ab("eval", "document.getElementById('s').value") !== '""') fail("an option was selected although two matched");
    log("ambiguous option label: paused, nothing selected");
    await reset();
  }
  site.close();
  console.log("e2e runner safety test ok");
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
