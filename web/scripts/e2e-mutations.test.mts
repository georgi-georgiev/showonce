// Mutation suite: the same skill against small, realistic changes to a page (renamed button, moved button, extra wrappers, duplicate links).
// Each variant must either still succeed or pause with a useful choice; nothing may silently click something else. Local fixture server, real Chrome,
// the built extension. Needs: pnpm dev, pnpm build:ext, a display, agent-browser installed. Run: pnpm --filter web test:mutations
// (Reuses the harness of e2e-extension.test.mts: keep the two in step.)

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
  console.log("e2e: page mutations");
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
  // ---- fixture site ----
  const page = (v: string) => {
    if (v === "loggedout") return `<!doctype html><meta charset="utf-8"><title>Sign in</title><h1>Sign in</h1><form onsubmit="return false"><label for="u">Username</label> <input id="u"> <label for="p">Password</label> <input id="p" type="password"> <button>Sign in</button></form>`;
    const button = v === "renamed" ? "Find" : "Search";
    const form = `<form id="f"><label for="q">Query</label> <input id="q" name="q" autocomplete="off"> ${v === "moved" ? "" : `<button type="submit"${v === "titled" ? ' title="Run the query [alt-s]"' : ""}>${button}</button>`}</form>`;
    const moved = v === "moved" ? `<footer><button type="submit" form="f">${button}</button></footer>` : "";
    const wrapped = (h: string) => v === "wrapped" ? `<div class="a"><section class="b"><div class="c">${h}</div></section></div>` : h;
    const links = `<a href="/works/1">Dune: Part One</a>${v === "duplicate" ? ` <a href="/works/2">Dune: Part Two</a>` : ""}`;
    return `<!doctype html><meta charset="utf-8"><title>Catalog</title><h1>Catalog</h1>${wrapped(form + moved)}<p id="out" role="status"></p><div id="res"></div>
<script>document.getElementById("f").addEventListener("submit", e => { e.preventDefault(); document.getElementById("out").textContent = "Results for " + document.getElementById("q").value; document.getElementById("res").innerHTML = ${JSON.stringify(links)}; });</script>`;
  };
  const site = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    res.setHeader("content-type", "text/html");
    res.end(u.pathname.startsWith("/works/") ? `<!doctype html><title>Work</title><h1>Work ${u.pathname.slice(7)}</h1>` : page(u.searchParams.get("v") ?? "base"));
  });
  await new Promise<void>(r => site.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
  const skillMd = (name: string, aka: boolean) => `---
name: ${name}
description: Search the fixture catalog and open the first result.
---

# ${name}

\`\`\`yaml skill
version: 1
allowedOrigins: ["${origin}"]
params:
  - name: query
    type: string
    description: What to search for
    example: Dune
steps:
  - id: s1
    action: type
    description: Type the query
    target: { role: textbox, name: Query }
    value: "{{query}}"
  - id: s2
    action: click
    description: Submit the search
    target: { role: button, name: Search${aka ? ", aka: [Find]" : ""} }
  - id: s3
    action: click
    description: Open the first result
    target: { role: link, href: /works/ }
checkpoints:
  - id: c1
    after: s2
    description: Results are shown
    assert: { kind: text_visible, text: "Results for {{query}}" }
  - id: c2
    after: s3
    description: Landed on a work page
    assert: { kind: url_matches, pattern: "/works/" }
\`\`\`
`;
  for (const [n, a] of [["mut-plain", false], ["mut-aka", true]] as const) await call(router.skills.saveVersion, { markdown: skillMd(n, a) }, { context: { userId: reg.user.id } });
  await panelEval("chrome.storage.local.set({ watch: false }); return 1");      // fast mode: no dwell on each action

  // outcome: "ok" = succeeds, "near" = pauses offering the nearest control, "pick" = pauses asking which of several matches
  const matrix: { v: string; skill: string; want: "ok" | "near" | "pick" | "login" }[] = [
    { v: "base", skill: "mut-plain", want: "ok" }, { v: "base", skill: "mut-aka", want: "ok" },
    { v: "moved", skill: "mut-plain", want: "ok" }, { v: "wrapped", skill: "mut-plain", want: "ok" },
    { v: "renamed", skill: "mut-plain", want: "near" }, { v: "renamed", skill: "mut-aka", want: "ok" },
    { v: "titled", skill: "mut-plain", want: "ok" },       // a tooltip unrelated to the visible text (Wikipedia's "Talk" tab): the visible text is still the name
    { v: "duplicate", skill: "mut-plain", want: "pick" },
    { v: "loggedout", skill: "mut-plain", want: "login" },
  ];
  for (const m of matrix) {
    ab("tab", "t1"); ab("open", `${origin}/?v=${m.v}`); await sleep(800); await activatePage(origin);
    await panelTab("Library");
    await until("skill card", async () => panelEval<boolean>(`const c=[...document.querySelectorAll('.card')].find(c=>c.querySelector('b').textContent===${JSON.stringify(m.skill)}); if(!c) return false; c.querySelector('[data-act=pick]').click(); return true`));
    await until("run form", async () => panelEval<boolean>("return !!document.querySelector('[data-param]')"));
    await panelEval(`const p=document.querySelector('[data-param]'); p.value='Dune'; p.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('[data-act=start]').click(); return 1`);
    const text = await until(`${m.skill} on "${m.v}" to finish`, async () => { const t = await panelText(); return /\bsucceeded\b|\bfailed\b|Paused/.test(t) ? t : false; }, 60000);
    const got = /\bsucceeded\b/.test(text) ? "ok" : /Paused/.test(text) && /asking you to sign in/.test(text) ? "login" : /Paused/.test(text) && /Find|nearest|closest/i.test(text) && m.v === "renamed" ? "near" : /Paused/.test(text) && /Dune: Part/.test(text) ? "pick" : "other";
    if (/Paused/.test(text)) await panelClick("[data-act=abort]");
    if (got !== m.want) fail(`${m.skill} on "${m.v}": wanted ${m.want}, got ${got}:\n${text.slice(0, 500)}`);
    log(`${m.skill} on ${m.v}: ${got}`);
    await panelTab("Library");
  }
  site.close();
  console.log("e2e mutations test ok");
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
