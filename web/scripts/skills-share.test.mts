// Sharing: grants by email (also to people who register later), view vs edit rights, owner-only management, revocation.
// Runs against DATABASE_URL (dev DB) with throwaway users that are removed in `finally`. Run: pnpm --filter web test:share
import { readFileSync } from "node:fs";
import { call } from "@orpc/server";
import { db } from "../src/server/db";
import { router } from "../src/server/router";

const md0 = readFileSync(new URL("../../packages/skill/examples/open-library-search.SKILL.md", import.meta.url), "utf8");
const tag = `sharetest-${Date.now()}`;
const ctx = (userId: string) => ({ context: { userId } });
const assert = (c: unknown, m: string) => { if (!c) throw new Error(`FAIL: ${m}`); };
const code = async (p: Promise<unknown>) => { try { await p; return "OK"; } catch (e) { return (e as { code?: string }).code ?? String(e); } };
const emails = [`${tag}-owner@showonce.test`, `${tag}-viewer@showonce.test`, `${tag}-editor@showonce.test`, `${tag}-late@showonce.test`, `${tag}-stranger@showonce.test`];

try {
  const mk = (e: string) => db.user.create({ data: { email: e, passwordHash: "x" } });
  const [owner, viewer, editor, , stranger] = [await mk(emails[0]), await mk(emails[1]), await mk(emails[2]), null, await mk(emails[4])];
  const saved = await call(router.skills.saveVersion, { markdown: md0.replace(/^name: .*/m, `name: ${tag}`) }, ctx(owner.id));
  const skillId = saved.skillId;
  const inList = async (u: string) => (await call(router.skills.list, undefined, ctx(u))).some(s => s.id === skillId);

  // before sharing nobody else sees it
  assert(!(await inList(viewer.id)), "viewer must not see an unshared skill");
  assert((await code(call(router.skills.get, { id: skillId }, ctx(viewer.id)))) === "NOT_FOUND", "unshared get is NOT_FOUND");

  // view-only grant; email matching is case-insensitive
  await call(router.skills.share, { skillId, email: emails[1].toUpperCase(), canEdit: false }, ctx(owner.id));
  assert(await inList(viewer.id), "viewer sees shared skill in list");
  const g = await call(router.skills.get, { id: skillId }, ctx(viewer.id));
  assert(g.canEdit === false && g.owner === false && g.shares.length === 0, "viewer: read-only, not owner, cannot see the share list");
  assert((await call(router.skills.list, undefined, ctx(viewer.id))).find(s => s.id === skillId)?.mine === false, "shared skill is not 'mine'");
  assert((await code(call(router.skills.saveVersion, { skillId, markdown: saved && md0.replace(/^name: .*/m, `name: ${tag}`) }, ctx(viewer.id)))) === "FORBIDDEN", "viewer cannot save a version");
  assert((await code(call(router.skills.share, { skillId, email: emails[4], canEdit: false }, ctx(viewer.id)))) === "FORBIDDEN", "viewer cannot share onward");
  assert((await code(call(router.skills.unshare, { skillId, email: emails[1] }, ctx(viewer.id)))) === "FORBIDDEN", "viewer cannot unshare");
  assert((await code(call(router.skills.delete, { id: skillId }, ctx(viewer.id)))) === "OK" && (await db.skill.count({ where: { id: skillId } })) === 1, "viewer delete only removes own share");
  assert(!(await inList(viewer.id)), "viewer no longer sees it after removing their share");
  await call(router.skills.share, { skillId, email: emails[1], canEdit: false }, ctx(owner.id));   // re-grant for the next checks

  // a viewer can run it; their run is theirs alone
  const run = await call(router.runs.start, { versionId: saved.versionId, inputs: { title: "Dune" } }, ctx(viewer.id));
  assert((await call(router.runs.forSkill, { skillId }, ctx(owner.id))).every(r => r.userId !== viewer.id), "owner does not see the viewer's runs");
  assert((await code(call(router.runs.get, { id: run.id }, ctx(owner.id)))) !== "OK", "owner cannot open the viewer's run");

  // edit grant
  await call(router.skills.share, { skillId, email: emails[2], canEdit: true }, ctx(owner.id));
  const v2 = await call(router.skills.saveVersion, { skillId, markdown: md0.replace(/^name: .*/m, `name: ${tag}`), note: "by editor" }, ctx(editor.id));
  assert(v2.number === 2, "editor can save a new version");
  assert((await code(call(router.skills.share, { skillId, email: emails[4], canEdit: false }, ctx(editor.id)))) === "FORBIDDEN", "editor still cannot share");

  // sharing needs an existing account: an address nobody registered is refused, and registering it later gives no access
  assert((await code(call(router.skills.share, { skillId, email: emails[3].toUpperCase(), canEdit: false }, ctx(owner.id)))) === "BAD_REQUEST", "sharing with an unregistered address is refused");
  const reg = await call(router.auth.register, { email: emails[3], password: "correct-horse-1" }, { context: { userId: null } });
  assert(!(await inList(reg.user.id)), "an account registered later sees nothing");
  await call(router.skills.share, { skillId, email: emails[3].toUpperCase(), canEdit: false }, ctx(owner.id));
  assert(await inList(reg.user.id), "once the owner shares with the existing account, it sees the skill");
  assert((await db.shareGrant.findFirst({ where: { skillId, recipientEmail: emails[3] } }))?.recipientId === reg.user.id, "the grant is bound to the account id");

  // owner sees all grants; strangers still see nothing; revoke works and removes access immediately
  assert((await call(router.skills.get, { id: skillId }, ctx(owner.id))).shares.length === 3, "owner sees 3 grants");
  assert(!(await inList(stranger.id)) && (await code(call(router.skills.get, { id: skillId }, ctx(stranger.id)))) === "NOT_FOUND", "stranger sees nothing");
  await call(router.skills.unshare, { skillId, email: emails[2].toUpperCase() }, ctx(owner.id));
  assert((await code(call(router.skills.get, { id: skillId }, ctx(editor.id)))) === "NOT_FOUND", "revoked editor loses access");
  assert((await code(call(router.skills.saveVersion, { skillId, markdown: md0.replace(/^name: .*/m, `name: ${tag}`) }, ctx(editor.id)))) === "NOT_FOUND", "revoked editor cannot save");
  // upgrading an existing grant changes rights without duplicating it
  await call(router.skills.share, { skillId, email: emails[1], canEdit: true }, ctx(owner.id));
  assert((await db.shareGrant.count({ where: { skillId, recipientEmail: emails[1] } })) === 1, "re-sharing updates, does not duplicate");
  assert((await call(router.skills.get, { id: skillId }, ctx(viewer.id))).canEdit === true, "viewer upgraded to editor");
  console.log("skills.share test ok");
} finally {
  const us = await db.user.findMany({ where: { email: { in: emails } }, select: { id: true } }); const ids = us.map(u => u.id);
  const skills = await db.skill.findMany({ where: { ownerId: { in: ids } }, select: { id: true } });
  await db.run.deleteMany({ where: { OR: [{ userId: { in: ids } }, { version: { skillId: { in: skills.map(s => s.id) } } }] } });
  await db.skill.deleteMany({ where: { ownerId: { in: ids } } });
  await db.shareGrant.deleteMany({ where: { recipientEmail: { in: emails } } });
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
}
