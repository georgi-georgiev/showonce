// Authorization + data test for skills.delete. Runs against the DB in DATABASE_URL (the dev Neon DB) using throwaway users/skills
// that it removes in `finally`. Run: pnpm --filter web test:delete
import { readFileSync } from "node:fs";
import { call } from "@orpc/server";
import { db } from "../src/server/db";
import { router } from "../src/server/router";

const md0 = readFileSync(new URL("../../packages/skill/examples/open-library-search.SKILL.md", import.meta.url), "utf8");
const tag = `deltest-${Date.now()}`;
const ctx = (userId: string) => ({ context: { userId } });
const assert = (c: unknown, m: string) => { if (!c) throw new Error(`FAIL: ${m}`); };
const code = async (p: Promise<unknown>) => { try { await p; return "OK"; } catch (e) { return (e as { code?: string }).code ?? String(e); } };

const users: string[] = [];
try {
  const mk = async (n: string) => { const u = await db.user.create({ data: { email: `${tag}-${n}@showonce.test`, passwordHash: "x" } }); users.push(u.id); return u; };
  const [a, b, c] = [await mk("owner"), await mk("recipient"), await mk("stranger")];

  const saved = await call(router.skills.saveVersion, { markdown: md0.replace(/^name: .*/m, `name: ${tag}`) }, ctx(a.id));
  const skillId = saved.skillId;
  const run = await call(router.runs.start, { versionId: saved.versionId, inputs: { title: "Dune" } }, ctx(a.id));
  await call(router.runs.logStep, { runId: run.id, index: 0, stepId: "s1", action: "navigate", status: "ok" }, ctx(a.id));
  await call(router.skills.share, { skillId, email: b.email, canEdit: true }, ctx(a.id));
  const exists = async () => !!(await db.skill.findUnique({ where: { id: skillId } }));

  // 1. a user with no access cannot see or delete it (404, not 403: existence is not leaked)
  assert((await code(call(router.skills.delete, { id: skillId }, ctx(c.id)))) === "NOT_FOUND", "stranger delete must be NOT_FOUND");
  assert(await exists(), "skill must survive a stranger's delete");

  // 2. a recipient (even with canEdit) only removes their own share
  const r2 = await call(router.skills.delete, { id: skillId }, ctx(b.id));
  assert(r2.removed === "share", "recipient delete removes the share only");
  assert(await exists(), "skill must survive a recipient's delete");
  assert((await call(router.skills.list, undefined, ctx(b.id))).every(s => s.id !== skillId), "removed share leaves recipient's library");
  assert((await call(router.skills.list, undefined, ctx(a.id))).some(s => s.id === skillId), "owner still has the skill");
  assert((await code(call(router.skills.get, { id: skillId }, ctx(b.id)))) === "NOT_FOUND", "recipient has no access after removal");

  // 3. owner delete removes skill, versions, shares, runs and run steps
  await call(router.skills.share, { skillId, email: b.email, canEdit: false }, ctx(a.id));
  const r3 = await call(router.skills.delete, { id: skillId }, ctx(a.id));
  assert(r3.removed === "skill", "owner delete removes the skill");
  assert(!(await exists()), "skill gone");
  assert((await db.skillVersion.count({ where: { skillId } })) === 0, "versions gone");
  assert((await db.shareGrant.count({ where: { skillId } })) === 0, "shares gone");
  assert((await db.run.count({ where: { id: run.id } })) === 0, "runs gone");
  assert((await db.runStep.count({ where: { runId: run.id } })) === 0, "run steps gone");

  // 4. deleting something that is already gone
  assert((await code(call(router.skills.delete, { id: skillId }, ctx(a.id)))) === "NOT_FOUND", "second delete is NOT_FOUND");
  console.log("skills.delete test ok");
} finally {
  const skills = await db.skill.findMany({ where: { ownerId: { in: users } }, select: { id: true } });
  await db.run.deleteMany({ where: { OR: [{ userId: { in: users } }, { version: { skillId: { in: skills.map(s => s.id) } } }] } });
  await db.skill.deleteMany({ where: { ownerId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
}
