// Versions are immutable and numbered; invalid skills are rejected; runs pin a version and log steps/checkpoints; run data is private.
// Runs against DATABASE_URL (dev DB) with a throwaway user removed in `finally`. Run: pnpm --filter web test:versions
import { readFileSync } from "node:fs";
import { call } from "@orpc/server";
import { db } from "../src/server/db";
import { router } from "../src/server/router";

const md0 = readFileSync(new URL("../../packages/skill/examples/open-library-search.SKILL.md", import.meta.url), "utf8");
const tag = `vertest-${Date.now()}`;
const named = (n: string, extra = "") => md0.replace(/^name: .*/m, `name: ${n}`).replace("Book title to search for", `Book title to search for${extra}`);
const ctx = (userId: string) => ({ context: { userId } });
const assert = (c: unknown, m: string) => { if (!c) throw new Error(`FAIL: ${m}`); };
const code = async (p: Promise<unknown>) => { try { await p; return "OK"; } catch (e) { return (e as { code?: string }).code ?? String(e); } };
const emails = [`${tag}-a@showonce.test`, `${tag}-b@showonce.test`];

try {
  const mk = (e: string) => db.user.create({ data: { email: e, passwordHash: "x" } });
  const [a, b] = [await mk(emails[0]), await mk(emails[1])];

  // new skill -> v1; same name by the same owner (no skillId) adds a version to that skill, not a duplicate
  const v1 = await call(router.skills.saveVersion, { markdown: named(tag), note: "first" }, ctx(a.id));
  assert(v1.number === 1, "first save is v1");
  const v2 = await call(router.skills.saveVersion, { skillId: v1.skillId, markdown: named(tag, " (edited)"), note: "second" }, ctx(a.id));
  assert(v2.number === 2 && v2.skillId === v1.skillId, "explicit skillId adds v2 to the same skill");
  const v3 = await call(router.skills.saveVersion, { markdown: named(tag, " (again)") }, ctx(a.id));
  assert(v3.number === 3 && v3.skillId === v1.skillId, "same name by the same owner becomes v3, not a new skill");
  assert((await db.skill.count({ where: { ownerId: a.id } })) === 1, "still exactly one skill");

  // concurrent saves: every one gets its own number (it used to read "last + 1" separately, so two saves could collide and one failed)
  const burst = await Promise.allSettled([1, 2, 3, 4, 5].map(i => call(router.skills.saveVersion, { skillId: v1.skillId, markdown: named(tag, ` (burst ${i})`) }, ctx(a.id))));
  assert(burst.every(r => r.status === "fulfilled"), `all concurrent saves succeed, got ${burst.map(r => r.status === "fulfilled" ? "ok" : String((r.reason as Error).message).slice(0, 40)).join(",")}`);
  const nums = burst.map(r => (r as PromiseFulfilledResult<{ number: number }>).value.number).sort((x, y) => x - y);
  assert(nums.join() === "4,5,6,7,8", `concurrent saves get distinct consecutive numbers, got ${nums.join()}`);
  // an edit made on top of an older version than the newest is refused, not silently placed above someone else's work
  assert((await code(call(router.skills.saveVersion, { skillId: v1.skillId, markdown: named(tag, " (stale)"), baseVersion: 3 }, ctx(a.id)))) === "CONFLICT", "saving on top of a stale base version is a CONFLICT");
  const fresh = await call(router.skills.saveVersion, { skillId: v1.skillId, markdown: named(tag, " (fresh)"), baseVersion: 8 }, ctx(a.id));
  assert(fresh.number === 9, "saving on top of the newest version works");
  const vs = (await db.skillVersion.findMany({ where: { skillId: v1.skillId }, orderBy: { number: "desc" } })).length; assert(vs === 9, `nothing extra was created by the refused save (${vs})`);

  // versions are immutable: earlier markdown is untouched by later saves, newest listed first, notes kept
  const got = await call(router.skills.get, { id: v1.skillId }, ctx(a.id));
  assert(got.versions.map(v => v.number).join() === "9,8,7,6,5,4,3,2,1", "versions listed newest first");
  assert(got.versions.find(v => v.number === 1)!.markdown === named(tag) && !got.versions.find(v => v.number === 1)!.markdown.includes("(edited)"), "v1 markdown unchanged by later versions");
  assert(got.versions.find(v => v.number === 2)!.note === "second", "note stored");
  assert(!("updateVersion" in router.skills) && !("editVersion" in router.skills), "no API exists to rewrite a version");

  // invalid markdown is rejected and creates nothing
  const before = await db.skillVersion.count({ where: { skillId: v1.skillId } });
  assert((await code(call(router.skills.saveVersion, { skillId: v1.skillId, markdown: "not a skill" }, ctx(a.id)))) === "BAD_REQUEST", "invalid SKILL.md is BAD_REQUEST");
  assert((await code(call(router.skills.saveVersion, { skillId: v1.skillId, markdown: named(tag).replace("{{title}}", "{{nope}}") }, ctx(a.id)))) === "BAD_REQUEST", "unknown {{param}} is rejected");
  assert((await db.skillVersion.count({ where: { skillId: v1.skillId } })) === before, "rejected saves create no version");
  // another user's save with the same name makes their own skill (slug is unique per owner), never touching the first
  const other = await call(router.skills.saveVersion, { markdown: named(tag) }, ctx(b.id));
  assert(other.skillId !== v1.skillId && other.number === 1, "same name for another owner is a separate skill");
  assert((await code(call(router.skills.saveVersion, { skillId: v1.skillId, markdown: named(tag) }, ctx(b.id)))) === "NOT_FOUND", "cannot save into someone else's skill");
  assert((await code(call(router.skills.getVersion, { versionId: v1.versionId }, ctx(b.id)))) === "NOT_FOUND", "cannot read someone else's version");

  // runs pin a version; later versions do not change them
  const run = await call(router.runs.start, { versionId: v1.versionId, inputs: { title: "Dune" } }, ctx(a.id));
  assert(run.versionId === v1.versionId && run.status === "running", "run starts running and pinned to v1");
  await call(router.skills.saveVersion, { skillId: v1.skillId, markdown: named(tag, " (v4)") }, ctx(a.id));
  assert((await db.run.findUniqueOrThrow({ where: { id: run.id } })).versionId === v1.versionId, "run stays pinned after a newer version");

  // step log: ordered, with checkpoint details
  await call(router.runs.logStep, { runId: run.id, index: 1, stepId: "s2", action: "click", status: "failed", detail: "not_found", checkpoint: [{ id: "c1", description: "x", passed: false, observed: "/y" }] }, ctx(a.id));
  await call(router.runs.logStep, { runId: run.id, index: 0, stepId: "s1", action: "navigate", status: "ok", detail: "opened" }, ctx(a.id));
  // run history never keeps query strings or page headings, and masks secret-looking input values
  const priv = await call(router.runs.start, { versionId: v1.versionId, inputs: { title: "Dune", token: "sk-ant-abcdefghijklmnopqrstuvwxyz" } }, ctx(a.id));
  await call(router.runs.logStep, { runId: priv.id, index: 0, stepId: "s1", action: "navigate", status: "failed", detail: "opened https://example.com/a?email=jane@example.com&x=1#f", checkpoint: [{ id: "c1", description: "d", passed: false, observed: "/search?q=… | Jane Doe's account", expected: "the page to show “Dune”" }] }, ctx(a.id));
  const pr = await call(router.runs.get, { id: priv.id }, ctx(a.id));
  const st = pr.steps[0]; const cp = JSON.stringify(st.checkpoint);
  assert(st.detail === "opened https://example.com/a", `stored detail has no query/fragment, got ${st.detail}`);
  assert(!cp.includes("Jane") && !cp.includes("q=") && cp.includes("Dune"), `stored checkpoint has no heading or query but keeps the expectation, got ${cp}`);
  assert((pr.inputs as Record<string, string>).title === "Dune" && (pr.inputs as Record<string, string>).token === "•••", "secret-looking input masked, ordinary input kept");
  await call(router.runs.finish, { runId: priv.id, status: "failed" }, ctx(a.id));
  const fin = await call(router.runs.finish, { runId: run.id, status: "failed" }, ctx(a.id));
  assert(fin.status === "failed" && fin.finishedAt, "finish sets status and finishedAt");
  const full = await call(router.runs.get, { id: run.id }, ctx(a.id));
  assert(full.steps.map(s => s.index).join() === "0,1", "steps returned in order");
  assert(Array.isArray(full.steps[1].checkpoint) && (full.steps[1].checkpoint as { passed: boolean }[])[0].passed === false, "checkpoint result stored");
  assert(full.version.number === 1 && full.version.skillId === v1.skillId, "run reports its pinned version");
  assert((await call(router.runs.forSkill, { skillId: v1.skillId }, ctx(a.id))).length === 2, "runs listed for the skill");
  const listed = (await call(router.skills.list, undefined, ctx(a.id))).find(x => x.id === v1.skillId);
  assert(listed?.attention?.status === "failed", "a skill whose last run failed is flagged as needing attention");
  const ok = await call(router.runs.start, { versionId: v1.versionId, inputs: { title: "Dune" } }, ctx(a.id));
  await call(router.runs.finish, { runId: ok.id, status: "succeeded" }, ctx(a.id));
  assert(!(await call(router.skills.list, undefined, ctx(a.id))).find(x => x.id === v1.skillId)?.attention, "a later successful run clears the flag");

  // run data is private and only the run's user can write to it
  assert((await code(call(router.runs.get, { id: run.id }, ctx(b.id)))) !== "OK", "other user cannot read the run");
  assert((await code(call(router.runs.logStep, { runId: run.id, index: 2, stepId: "s3", action: "click", status: "ok" }, ctx(b.id)))) !== "OK", "other user cannot log steps");
  assert((await code(call(router.runs.finish, { runId: run.id, status: "succeeded" }, ctx(b.id)))) !== "OK", "other user cannot finish the run");
  assert((await code(call(router.runs.start, { versionId: other.versionId, inputs: {} }, ctx(a.id)))) === "NOT_FOUND", "cannot start a run on a skill you cannot access");
  // abandoned runs: "running" with no recent activity is swept to interrupted, finished at its last activity; live runs are untouched
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const dead = await db.run.create({ data: { userId: a.id, versionId: v1.versionId, inputs: {}, startedAt: old } });
  const live = await db.run.create({ data: { userId: a.id, versionId: v1.versionId, inputs: {}, startedAt: old } });
  await db.runStep.create({ data: { runId: live.id, index: 0, stepId: "s1", action: "navigate", status: "ok" } });   // recent step = still alive
  await call(router.runs.forSkill, { skillId: v1.skillId }, ctx(a.id));
  const deadAfter = await db.run.findUniqueOrThrow({ where: { id: dead.id } }); const liveAfter = await db.run.findUniqueOrThrow({ where: { id: live.id } });
  assert(deadAfter.status === "interrupted" && deadAfter.finishedAt?.getTime() === old.getTime(), "abandoned run swept to interrupted");
  assert(liveAfter.status === "running", "run with recent activity is not swept");
  assert((await db.run.findUniqueOrThrow({ where: { id: run.id } })).status === "failed", "run status unchanged by the rejected writes");
  console.log("skills versions+runs test ok");
} finally {
  const us = await db.user.findMany({ where: { email: { in: emails } }, select: { id: true } }); const ids = us.map(u => u.id);
  const skills = await db.skill.findMany({ where: { ownerId: { in: ids } }, select: { id: true } });
  await db.run.deleteMany({ where: { OR: [{ userId: { in: ids } }, { version: { skillId: { in: skills.map(s => s.id) } } }] } });
  await db.skill.deleteMany({ where: { ownerId: { in: ids } } });
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
}
