// Account trust: a share binds to an existing account (found by email) and never to an address, so registering an address later gets nothing;
// sign-in and registration are rate limited, and model calls have a per-account budget.
// Runs against DATABASE_URL (dev DB) with throwaway users removed in `finally`. Run: pnpm --filter web test:auth
import { readFileSync } from "node:fs";
import { call } from "@orpc/server";
import { db } from "../src/server/db";
import { router } from "../src/server/router";

process.env.LIMIT_GENERATE_DAY = "2"; process.env.LIMIT_FILL_DAY = "2";
const md0 = readFileSync(new URL("../../packages/skill/examples/open-library-search.SKILL.md", import.meta.url), "utf8");
const tag = `authtest-${Date.now()}`;
const ctx = (userId: string | null, ip = `10.0.0.${Math.floor(Math.random() * 250)}`) => ({ context: { userId, ip } });
const assert = (c: unknown, m: string) => { if (!c) throw new Error(`FAIL: ${m}`); };
const code = async (p: Promise<unknown>) => { try { await p; return "OK"; } catch (e) { return (e as { code?: string }).code ?? String(e); } };
const emails = { owner: `${tag}-owner@showonce.test`, victim: `${tag}-victim@showonce.test`, limit: `${tag}-limit@showonce.test`, budget: `${tag}-budget@showonce.test` };

try {
  const ownerUser = await db.user.create({ data: { email: emails.owner, passwordHash: "x" } });
  const saved = await call(router.skills.saveVersion, { markdown: md0.replace(/^name: .*/m, `name: ${tag}`) }, ctx(ownerUser.id));

  // an address with no account cannot be shared with: there is nobody to give access to
  assert((await code(call(router.skills.share, { skillId: saved.skillId, email: emails.victim, canEdit: true }, ctx(ownerUser.id)))) === "BAD_REQUEST", "sharing with an address that has no account is refused");
  assert((await db.shareGrant.count({ where: { skillId: saved.skillId } })) === 0, "the refused share left no pending grant behind");
  // so someone who registers that address afterwards gets nothing
  const att = await call(router.auth.register, { email: emails.victim, password: "correct-horse-1" }, ctx(null));
  assert(!(await call(router.skills.list, undefined, ctx(att.user.id))).some(s => s.id === saved.skillId), "a later registrant of that address sees nothing");
  assert((await code(call(router.skills.get, { id: saved.skillId }, ctx(att.user.id)))) === "NOT_FOUND", "and cannot open it");
  // with an account, the share binds to that account (by id), found by email in any letter case
  const g = await call(router.skills.share, { skillId: saved.skillId, email: emails.victim.toUpperCase(), canEdit: false }, ctx(ownerUser.id));
  assert(g.recipientId === att.user.id, "the grant is bound to the account's id");
  assert((await call(router.skills.list, undefined, ctx(att.user.id))).some(s => s.id === saved.skillId), "the recipient sees the shared skill");
  assert((await code(call(router.auth.register, { email: emails.victim, password: "another-pass-1" }, ctx(null)))) === "CONFLICT", "an address with an account cannot be registered again");

  // sign-in is throttled per address, whatever the password
  await call(router.auth.register, { email: emails.limit, password: "correct-horse-1" }, ctx(null));
  const results: string[] = [];
  for (let i = 0; i < 12; i++) results.push(await code(call(router.auth.login, { email: emails.limit, password: i === 11 ? "correct-horse-1" : "wrong-password" }, ctx(null))));
  assert(results.slice(0, 10).every(r => r === "UNAUTHORIZED"), `first attempts answer normally, got ${results.join()}`);
  assert(results[10] === "TOO_MANY_REQUESTS" && results[11] === "TOO_MANY_REQUESTS", `later attempts are throttled even with the right password, got ${results.slice(10).join()}`);

  // registration is throttled per source address
  const same = "203.0.113.77"; const reg: string[] = [];
  for (let i = 0; i < 12; i++) reg.push(await code(call(router.auth.register, { email: `${tag}-r${i}@showonce.test`, password: "correct-horse-1" }, ctx(null, same))));
  assert(reg.filter(r => r === "OK").length === 10 && reg.slice(10).every(r => r === "TOO_MANY_REQUESTS"), `registration allows 10 per hour per address, got ${reg.join()}`);

  // model calls have a per-account daily budget
  const b = await call(router.auth.register, { email: emails.budget, password: "correct-horse-1" }, ctx(null));
  const ev = [{ kind: "navigate" as const, url: "https://example.com/", ts: 1 }];
  const gen = [] as string[]; for (let i = 0; i < 3; i++) gen.push(await code(call(router.skills.generate, { events: ev }, ctx(b.user.id))));
  assert(gen.join() === "OK,OK,TOO_MANY_REQUESTS", `generate is limited per account, got ${gen.join()}`);
  const fill = [] as string[]; for (let i = 0; i < 3; i++) fill.push(await code(call(router.skills.fillParams, { request: "x", params: [], today: "2026-01-01" }, ctx(b.user.id))));
  assert(fill.join() === "OK,OK,TOO_MANY_REQUESTS", `fillParams is limited per account, got ${fill.join()}`);
  // "Use AI" off: nothing leaves the server for the AI service; on: the recording is sent (through the sanitizer)
  const realFetch = globalThis.fetch; const urls: string[] = []; process.env.AI_GATEWAY_API_KEY = "test-key-not-real";
  globalThis.fetch = (async (u: RequestInfo | URL, init?: RequestInit) => { urls.push(String(u)); return new Response(JSON.stringify({ choices: [{ message: { content: "not a skill" } }] }), { status: 200 }); }) as typeof fetch;
  try {
    const c = await call(router.auth.register, { email: `${tag}-gen@showonce.test`, password: "correct-horse-1" }, ctx(null));
    const off = await call(router.skills.generate, { events: ev, useAi: false }, ctx(c.user.id));
    assert(off.source === "heuristic" && urls.length === 0, `with AI off nothing is sent to the AI service, got ${urls.length} request(s)`);
    await call(router.skills.generate, { events: ev }, ctx(c.user.id));
    assert(urls.length > 0 && urls.every(u => u.includes("ai-gateway")), "with AI on the recording goes to the AI gateway");
  } finally { globalThis.fetch = realFetch; delete process.env.AI_GATEWAY_API_KEY; }
  console.log("auth safety test ok");
} finally {
  const us = await db.user.findMany({ where: { email: { startsWith: tag } }, select: { id: true } }); const ids = us.map(u => u.id);
  const skills = await db.skill.findMany({ where: { ownerId: { in: ids } }, select: { id: true } });
  await db.run.deleteMany({ where: { OR: [{ userId: { in: ids } }, { version: { skillId: { in: skills.map(s => s.id) } } }] } });
  await db.skill.deleteMany({ where: { ownerId: { in: ids } } });
  await db.shareGrant.deleteMany({ where: { recipientEmail: { startsWith: tag } } });
  await db.rateEvent.deleteMany({ where: { key: { contains: tag } } });
  await db.rateEvent.deleteMany({ where: { key: { contains: "203.0.113.77" } } });
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
}
