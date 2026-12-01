// Records a short product demo: record one task, edit the skill, run it again with new inputs.
// Real Chrome (via agent-browser) + the built extension + the local web app. Two windows side by side (the site and the side panel);
// each window is captured with CDP screencast (no OS screen-recording permission needed), then ffmpeg joins them.
// Needs: `pnpm dev` (:3001), `pnpm build:ext`, network, a display, ffmpeg.
// Run: pnpm --filter web exec tsx scripts/demo-video.mts <wikipedia|github|httpbin> [outDir]
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { call } from "@orpc/server";
import { db } from "../src/server/db";
import { router } from "../src/server/router";

const AB = "0.45.0", DIST = resolve(import.meta.dirname, "../../extension/dist");
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const log = (m: string) => console.log(`  ${m}`);
const fail = (m: string): never => { throw new Error(`FAIL: ${m}`); };
const ab = (...a: string[]) => { try { return execFileSync("npx", ["-y", `agent-browser@${AB}`, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60000 }).trim(); } catch (e) { return `ERR ${(e as Error).message}`; } };
const extId = [...createHash("sha256").update(DIST).digest("hex").slice(0, 32)].map(x => String.fromCharCode(97 + parseInt(x, 16))).join("");

class Cdp {
  private n = 0; private pending = new Map<number, (v: any) => void>(); private on = new Map<string, (p: any) => void>(); ws!: WebSocket;
  static async open(url: string) { const c = new Cdp(); c.ws = new WebSocket(url); await new Promise(r => (c.ws.onopen = r));
    c.ws.onmessage = m => { const j = JSON.parse(String(m.data)); if (j.id && c.pending.has(j.id)) { c.pending.get(j.id)!(j); c.pending.delete(j.id); } else if (j.method) c.on.get(j.method)?.(j.params); }; return c; }
  send(method: string, params: object = {}) { const id = ++this.n; return new Promise<any>(r => { this.pending.set(id, r); this.ws.send(JSON.stringify({ id, method, params })); }); }
  listen(method: string, fn: (p: any) => void) { this.on.set(method, fn); }
  async eval<T = any>(expression: string): Promise<T> { const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text + " " + JSON.stringify(r.result.exceptionDetails.exception?.description ?? "")); return r.result?.result?.value as T; }
}

// A visible cursor (CDP input has none) and a caption strip, injected into every document of a window.
const CURSOR = `(() => { if (window.__cur) return; window.__cur = 1;
  const c = document.createElement('div'); c.style.cssText = 'position:fixed;left:0;top:0;width:24px;height:24px;z-index:2147483647;pointer-events:none;display:none;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))';
  c.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M4 2 L4 19 L8.6 14.8 L11.6 21.6 L14.4 20.4 L11.4 13.8 L17.6 13.6 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  const r = document.createElement('div'); r.style.cssText = 'position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:3px solid #e8613c;z-index:2147483646;pointer-events:none;opacity:0';
  const add = () => { document.documentElement.appendChild(r); document.documentElement.appendChild(c); };
  if (document.documentElement) add(); else document.addEventListener('DOMContentLoaded', add);
  addEventListener('mousemove', e => { c.style.display = 'block'; c.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'; }, true);
  addEventListener('mousedown', e => { r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; r.animate([{ opacity: .9, transform: 'scale(.4)' }, { opacity: 0, transform: 'scale(1.3)' }], { duration: 450 }); }, true);
})()`;
const CAPTION = (t: string) => `(() => { let e = document.getElementById('__cap'); if (!e) { e = document.createElement('div'); e.id = '__cap';
  e.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483645;padding:10px 14px;background:#1a1612;color:#fff;font:600 14px/1.3 system-ui,sans-serif;pointer-events:none'; document.documentElement.appendChild(e); }
  e.textContent = ${JSON.stringify(t)}; })()`;

interface Demo { name: string; startUrl: string; skillName: string; label: string; record: (d: Ctx) => Promise<void>; runInputs: string[][]; inputLabel: string; }
interface Ctx { page: Cdp; panel: Cdp; click: (c: Cdp, sel: string) => Promise<void>; type: (c: Cdp, sel: string, text: string, replace?: boolean) => Promise<void>; press: (c: Cdp, key: string) => Promise<void>; pause: (ms: number) => Promise<void>; waitPage: (cond: string, ms?: number) => Promise<void>; }

const demos: Record<string, Demo> = {
  wikipedia: {
    name: "wikipedia", startUrl: "https://en.wikipedia.org/wiki/Main_Page", skillName: "wikipedia", label: "Look up a person on Wikipedia", inputLabel: "Who to look up",
    runInputs: [["Marie Curie"], ["Alan Turing"]],
    record: async d => { await d.click(d.page, "input[name=search]"); await d.type(d.page, "input[name=search]", "Sam Altman"); await d.press(d.page, "Enter"); await d.waitPage("/Sam_Altman|search=/.test(location.href)"); await d.pause(1800); },
  },
  github: {
    name: "github", startUrl: "https://github.com/facebook/docusaurus/issues", skillName: "github", label: "Search a repo's issues", inputLabel: "Repository owner",
    runInputs: [["vercel", "next.js", "is:issue state:open hydration"], ["nodejs", "node", "is:issue state:open stream"]],
    record: async d => { const f = "#issues-index-filter-input"; await d.click(d.page, f); await d.type(d.page, f, "sidebar"); await d.press(d.page, "Enter"); await d.waitPage("/[?&]q=/.test(location.search)"); await d.pause(2200); },
  },
  httpbin: {
    name: "httpbin", startUrl: "https://httpbin.org/forms/post", skillName: "httpbin", label: "Fill a form and send it", inputLabel: "Customer name",
    runInputs: [["Dana Lee", "dana@example.com", "Large", "Leave it at the door"], ["Sam Rivera", "sam@example.com", "Small", "Call when you arrive"]],
    record: async d => { await d.click(d.page, "input[name=custname]"); await d.type(d.page, "input[name=custname]", "Alex Morgan"); await d.pause(300); await d.click(d.page, "input[name=custemail]"); await d.type(d.page, "input[name=custemail]", "alex@example.com"); await d.pause(300); await d.click(d.page, "input[name=size][value=medium]"); await d.pause(300); await d.click(d.page, "textarea[name=comments]"); await d.type(d.page, "textarea[name=comments]", "Please ring the bell"); await d.pause(300); await d.click(d.page, "form button"); await d.waitPage("location.pathname === '/post'"); await d.pause(1500); },
  },
};

async function compose() {
  const meta = JSON.parse(readFileSync(`${out}/meta.json`, "utf8")) as { frames: typeof frames; fast: [number, number, number][] };
  const fr = meta.frames;
  const build = (kind: "page" | "panel") => { const f = fr[kind]; const list = f.map((x, i) => `file '${x.file}'\nduration ${Math.max(0.0005, ((f[i + 1]?.ts ?? x.ts + 0.5) - x.ts)).toFixed(4)}`).join("\n") + `\nfile '${f.at(-1)!.file}'\n`;
    writeFileSync(`${out}/${kind}.txt`, list); execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${out}/${kind}.txt`, "-vf", `fps=25,scale=-2:760`, "-pix_fmt", "yuv420p", `${out}/${kind}.mp4`]); };
  build("page"); build("panel");   // true frame times (no minimum duration), or the busier window drifts behind the other
  const T = (x: number) => Math.max(0, x - fr.page[0].ts).toFixed(2);
  // speed up the waiting for the AI (marked); everything else stays real time
  const cuts = meta.fast.filter(([a, b]) => b - a > 3);
  const parts: string[] = [], seg: string[] = []; let at = 0, k = 0;
  for (const [a, b, f] of cuts) { parts.push(`[v${k}]trim=${at}:${T(a)},setpts=PTS-STARTPTS[s${k}]`, `[v${k + 1}]trim=${T(a)}:${T(b)},setpts=(PTS-STARTPTS)/${f}[s${k + 1}]`); seg.push(`[s${k}][s${k + 1}]`); k += 2; at = Number(T(b)); }
  parts.push(`[v${k}]trim=${at},setpts=PTS-STARTPTS[s${k}]`); seg.push(`[s${k}]`);
  const n = k + 1;
  const fc = `[0:v][1:v]hstack=inputs=2:shortest=1,format=yuv420p,split=${n}${Array.from({ length: n }, (_, i) => `[v${i}]`).join("")};${parts.join(";")};${seg.join("")}concat=n=${n}[o]`;
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", `${out}/page.mp4`, "-i", `${out}/panel.mp4`, "-filter_complex", fc, "-map", "[o]", "-c:v", "libx264", "-crf", "27", "-preset", "slow", "-movflags", "+faststart", "-an", `${out}/${demo.name}.mp4`]);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-ss", "6", "-i", `${out}/${demo.name}.mp4`, "-frames:v", "1", "-q:v", "3", `${out}/${demo.name}.jpg`]);
  log(`video: ${out}/${demo.name}.mp4`);
}

const which = process.argv[2] ?? ""; const demo = demos[which] ?? fail(`usage: demo-video.mts <${Object.keys(demos).join("|")}> [outDir]`);
const out = resolve(process.argv[3] ?? `${import.meta.dirname}/../../.demo/${demo.name}`);
const email = "demo@showonce.test", password = `Demo-${randomBytes(9).toString("hex")}`;
const frames = { page: [] as { ts: number; file: string }[], panel: [] as { ts: number; file: string }[] };
const marks: { t: number; text: string }[] = []; const fast: [number, number, number][] = [];   // [from, to, speed-up factor] in epoch seconds
let t0 = 0;
if (process.argv[4] === "compose") { await compose(); process.exit(0); }
async function cleanup() {   // removes only the throwaway demo account and what it created
  await db.rateEvent.deleteMany({ where: { key: { in: [`login:e:${email}`, "login:ip:127.0.0.1", "login:ip:::1", "login:ip:::ffff:127.0.0.1", "login:ip:unknown"] } } });   // only this machine's own counters, so repeated takes are not throttled
  const u = await db.user.findUnique({ where: { email } }); if (!u) return;
  const skills = await db.skill.findMany({ where: { ownerId: u.id }, select: { id: true } });
  await db.run.deleteMany({ where: { OR: [{ userId: u.id }, { version: { skillId: { in: skills.map(x => x.id) } } }] } });
  await db.skill.deleteMany({ where: { ownerId: u.id } }); await db.session.deleteMany({ where: { userId: u.id } }); await db.user.delete({ where: { id: u.id } });
}
try {
  console.log(`demo: ${demo.name}`);
  rmSync(out, { recursive: true, force: true }); mkdirSync(`${out}/page`, { recursive: true }); mkdirSync(`${out}/panel`, { recursive: true });
  await cleanup();
  await call(router.auth.register, { email, password }, { context: { userId: null, ip: `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`, origin: "http://localhost:3001" } as never });

  ab("close");
  if (ab("--headed", "--extension", DIST, "open", demo.startUrl).startsWith("ERR")) fail("could not launch Chrome");
  const port = new URL(ab("get", "cdp-url").split("\n").pop()!).port;
  const list = async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { id: string; type: string; url: string; webSocketDebuggerUrl: string }[];
  const browser = await Cdp.open((await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl);
  const pageT = (await list()).find(t => t.type === "page" && t.url.startsWith("http")) ?? fail("no page");
  const mk = (await browser.send("Target.createTarget", { url: `chrome-extension://${extId}/sidepanel.html`, newWindow: true, width: 420, height: 800 })).result.targetId as string;
  const bounds = async (id: string, b: object) => { const w = (await browser.send("Browser.getWindowForTarget", { targetId: id })).result.windowId; await browser.send("Browser.setWindowBounds", { windowId: w, bounds: { windowState: "normal", ...b } }); };
  await bounds(pageT.id, { left: 0, top: 25, width: 1130, height: 900 }); await bounds(mk, { left: 1132, top: 25, width: 380, height: 900 });
  await sleep(1200);
  const page = await Cdp.open(pageT.webSocketDebuggerUrl);
  const panel = await Cdp.open((await list()).find(t => t.type === "page" && t.url.includes("/sidepanel.html"))!.webSocketDebuggerUrl);
  await panel.send("Page.addScriptToEvaluateOnNewDocument", { source: "document.documentElement.style.zoom = '1.3'" }); await panel.eval("document.documentElement.style.zoom = '1.3'");
  for (const c of [page, panel]) { await c.send("Page.enable"); await c.send("Runtime.enable"); await c.send("Page.addScriptToEvaluateOnNewDocument", { source: CURSOR }); await c.eval(CURSOR); }
  for (const c of [page, panel]) await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });   // an unfocused window is painted late; make both behave as focused so the video is in sync
  const focusPage = () => browser.send("Target.activateTarget", { targetId: pageT.id });
  const until = async (what: string, fn: () => Promise<any>, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn().catch(() => false); if (v) return v; await sleep(400); } return fail(`timed out: ${what}`); };
  const ptext = () => panel.eval<string>("document.body.innerText");

  await focusPage(); log(`panel visibility after focusing the page: ${await panel.eval<string>("document.visibilityState + ' focus=' + document.hasFocus()")}`);
  // sign in off camera
  await until("panel login form", async () => (await ptext()).includes("Sign in"));
  await panel.eval(`document.querySelector('#email').value=${JSON.stringify(email)}; document.querySelector('#pw').value=${JSON.stringify(password)}; document.querySelector('[data-act=login]').click(); 1`);
  await until("signed in", async () => (await ptext()).includes(email));
  await focusPage(); await sleep(800);

  // ---------- human-paced input ----------
  const pos = new Map<Cdp, { x: number; y: number }>();
  const centre = async (c: Cdp, sel: string) => { const r = await c.eval<{ x: number; y: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; let b = e.getBoundingClientRect(); if (b.top < 0 || b.bottom > innerHeight) { e.scrollIntoView({ block: 'center' }); b = e.getBoundingClientRect(); } return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); return r ?? fail(`not found: ${sel}`); };
  const moveTo = async (c: Cdp, x: number, y: number) => { const from = pos.get(c) ?? { x: x - 80, y: y + 60 }; const n = 22;
    for (let i = 1; i <= n; i++) { const k = i / n, e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e }); await sleep(16); } pos.set(c, { x, y }); };
  const click = async (c: Cdp, sel: string) => { await until(`element ${sel}`, () => centre(c, sel)); const { x, y } = await centre(c, sel); await moveTo(c, x, y); await sleep(220);
    await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 }); await sleep(90); await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 }); await sleep(350); };
  const type = async (c: Cdp, sel: string, text: string, replace = false) => { if (!(await c.eval<boolean>(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`))) fail(`not focused after click: ${sel} ${JSON.stringify(await c.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const r = e.getBoundingClientRect(); const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return { rect: [r.x, r.y, r.width, r.height], active: document.activeElement?.tagName + '#' + document.activeElement?.id, at: at?.tagName + '#' + at?.id + '.' + at?.className, focus: document.hasFocus(), vp: [innerWidth, innerHeight, devicePixelRatio], pos: ${JSON.stringify([...pos.values()])} }; })()`))}`); if (replace) await c.eval(`document.querySelector(${JSON.stringify(sel)}).select(); 1`);
    for (const ch of text) { await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch }); await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch }); await sleep(55 + Math.random() * 70); } await sleep(250); };
  const press = async (c: Cdp, key: string) => { const k = { Enter: { code: "Enter", vk: 13, text: "\r" } }[key as "Enter"]!; await c.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: k.code, windowsVirtualKeyCode: k.vk, text: k.text }); await c.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: k.code, windowsVirtualKeyCode: k.vk }); await sleep(300); };
  const pause = sleep;
  const waitPage = async (cond: string, ms = 30000) => { await until(`page: ${cond}`, () => page.eval<boolean>(`!!(${cond})`), ms); };
  const scrollPanel = async (dy: number) => { for (let i = 0; i < 8; i++) { await panel.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 200, y: 400, deltaX: 0, deltaY: dy / 8 }); await sleep(60); } await sleep(500); };
  const caption = async (text: string) => { marks.push({ t: Date.now() / 1000, text }); await panel.eval(CAPTION(text)); };
  // waits for a run to end; if the runner asks to confirm a risky step, show that to the viewer and say yes
  let shownRisk = false;
  const finishRun = async (what: string) => { const end = Date.now() + 150000; let asked = shownRisk;
    while (Date.now() < end) { const t = await ptext();
      if (/Confirm \w+ action/.test(t)) { if (!asked) { asked = shownRisk = true; await caption("A risky step: ShowOnce asks before it clicks"); await pause(3200); } await click(panel, "[data-act=confirm-yes]"); await pause(600); continue; }
      if (/\bsucceeded\b|\bfailed\b|Paused/.test(t)) return t; await sleep(400); }
    return fail(`timed out: ${what}`); };
  const ctx: Ctx = { page, panel, click, type, press, pause, waitPage };

  // ---------- start capturing ----------
  const grab = (c: Cdp, kind: "page" | "panel") => { let n = 0; c.listen("Page.screencastFrame", p => { const file = `${out}/${kind}/${String(++n).padStart(6, "0")}.jpg`; writeFileSync(file, Buffer.from(p.data, "base64")); frames[kind].push({ ts: p.metadata.timestamp, file }); c.send("Page.screencastFrameAck", { sessionId: p.sessionId }); }); return c.send("Page.startScreencast", { format: "jpeg", quality: 88, everyNthFrame: 1 }); };
  await grab(page, "page"); await grab(panel, "panel"); t0 = Date.now() / 1000; await sleep(1500);

  // ---------- 1. record ----------
  await caption("1  Show it once: press Record and do the task");
  await click(panel, "[data-act=rec-start]"); await focusPage(); await until("recording", async () => (await ptext()).includes("Recording")); await pause(900);
  await demo.record(ctx);
  await pause(600); await click(panel, "[data-act=rec-stop]");
  await caption("You see exactly what would be sent. AI is optional.");
  await until("what-will-be-sent screen", async () => (await ptext()).includes("Before the skill is built")); await pause(2800);
  await click(panel, "[data-act=rec-build]");
  const g0 = Date.now() / 1000;
  await until("review", async () => panel.eval<boolean>("document.querySelectorAll('[data-step]').length > 0"), 120000); fast.push([g0, Date.now() / 1000 - 1, 10]);

  log(`generated skill:\n${(await panel.eval<string>("document.querySelector('#md')?.value ?? ''")).split('```yaml skill')[1]?.slice(0, 1800)}`);
  // ---------- 2. review and edit ----------
  await caption("2  Check it and edit it in plain language");
  await pause(1600); await scrollPanel(380); await pause(900); await scrollPanel(380); await pause(900); await scrollPanel(-760); await pause(500);
  const lab = "[data-rv=param-label]";
  await click(panel, lab); await type(panel, lab, demo.inputLabel, true);
  await panel.eval(`document.querySelector(${JSON.stringify(lab)}).dispatchEvent(new Event('input',{bubbles:true})); 1`); await pause(900);
  await caption("Try it on the page before saving"); await focusPage();
  await click(panel, "[data-act=test]"); await focusPage(); const tt0 = Date.now() / 1000;
  const tested = await finishRun("test result"); fast.push([tt0 + 1.5, Date.now() / 1000 - 4, 4]);
  if (!/\bsucceeded\b/.test(tested)) fail(`Test it did not succeed:\n${tested.slice(0, 500)}`);
  await pause(1600); await click(panel, "[data-act=back-to-draft]"); await pause(700);
  await click(panel, "[data-act=save]"); await until("saved to library", async () => (await ptext()).includes("Run")); await pause(1500);

  // ---------- 3. run with new inputs ----------
  for (const [i, value] of demo.runInputs.entries()) {
    await caption(i === 0 ? "3  Run it again with something new" : "…and again, with another input");
    if (i > 0) await page.send("Page.navigate", { url: demo.startUrl }), await pause(1800);
    await click(panel, "[data-act=pick]"); await pause(500);
    const sels = await panel.eval<string[]>("[...document.querySelectorAll('[data-param]')].map(e => '[data-param=' + e.getAttribute('data-param') + ']')");
    if (sels.length !== value.length) fail(`run form has ${sels.length} inputs, demo gives ${value.length}: ${sels.join(" ")}`);
    for (const [j, v] of value.entries()) { const sel = sels[j]; const isSel = await panel.eval<boolean>(`document.querySelector(${JSON.stringify(sel)}).tagName === 'SELECT'`);
      if (isSel) { const q = await centre(panel, sel); await moveTo(panel, q.x, q.y); await pause(500); } else await click(panel, sel);
      if (isSel) await panel.eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const o = [...e.options].find(x => x.value.toLowerCase() === ${JSON.stringify(v.toLowerCase())} || x.text.toLowerCase() === ${JSON.stringify(v.toLowerCase())}); e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      else await type(panel, sel, v, true); await pause(300); }
    await pause(400);
    await focusPage(); await click(panel, "[data-act=start]"); await focusPage(); const r0 = Date.now() / 1000;
    const done = await finishRun("run to finish"); fast.push([r0 + 1.5, Date.now() / 1000 - (i > 0 ? 4 : 8), i > 0 ? 4 : 2]);
    if (!/\bsucceeded\b/.test(done)) fail(`run ${i + 1} did not succeed:\n${done.slice(0, 500)}`);
    await pause(2600);
    if (i < demo.runInputs.length - 1) { await panel.eval("document.querySelector('[data-tab=library]')?.click(); 1"); await pause(900); }
  }
  await caption("Done. ShowOnce asks before anything risky and stops when something is off."); await pause(2500);
  await page.send("Page.stopScreencast"); await panel.send("Page.stopScreencast");

  writeFileSync(`${out}/meta.json`, JSON.stringify({ frames, fast }));
  await compose();
} catch (e) { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }
finally { ab("close"); await cleanup().catch(() => {}); await db.$disconnect(); }
