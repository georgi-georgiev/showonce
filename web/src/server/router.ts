import { os, ORPCError } from "@orpc/server";
import { z } from "zod";
import { parseSkill, RecordedEventSchema, redactForLog, redactInputs } from "@showonce/skill";
import { db } from "./db";
import { createSession, hashPassword, verifyPassword } from "./auth";
import { limits } from "./limits";
import { fillParams, generateSkill } from "./llm";

export interface Ctx { userId: string | null; ip?: string; origin?: string }
const base = os.$context<Ctx>();
const authed = base.use(({ context, next }) => {
  if (!context.userId) throw new ORPCError("UNAUTHORIZED");
  return next({ context: { userId: context.userId } });
});

async function me(userId: string) { return db.user.findUniqueOrThrow({ where: { id: userId } }); }
/** Can read = owner or share recipient. Can edit = owner or grant.canEdit. */
async function access(skillId: string, userId: string) {
  const u = await me(userId);
  const skill = await db.skill.findUnique({ where: { id: skillId }, include: { shares: true } });
  if (!skill) throw new ORPCError("NOT_FOUND");
  const owner = skill.ownerId === userId;
  // A grant belongs to an account (its id, fixed when the owner shared), never to an address: whoever registers that address later gets nothing.
  const grant = skill.shares.find((s: { recipientId: string | null; canEdit: boolean }) => s.recipientId === u.id);
  if (!owner && !grant) throw new ORPCError("NOT_FOUND");
  return { skill, owner, canEdit: owner || !!grant?.canEdit };
}

/** Runs only finish when the extension tells us. If Chrome was closed or the service worker died, the row would stay "running" forever, so a run with no activity for this long is recorded as interrupted. */
const STALE_RUN_MS = 30 * 60 * 1000;
async function sweepStaleRuns(userId: string) {
  const cutoff = new Date(Date.now() - STALE_RUN_MS);
  const stale = await db.run.findMany({ where: { userId, status: "running", startedAt: { lt: cutoff }, steps: { none: { at: { gte: cutoff } } } }, select: { id: true, startedAt: true, steps: { select: { at: true }, orderBy: { at: "desc" }, take: 1 } } });
  for (const r of stale) await db.run.updateMany({ where: { id: r.id, status: "running" }, data: { status: "interrupted", finishedAt: r.steps[0]?.at ?? r.startedAt } });
}

export const router = {
  auth: {
    register: base.input(z.object({ email: z.string().email(), password: z.string().min(8), name: z.string().optional() }))
      .handler(async ({ input, context }) => {
        await limits.register(context.ip);
        const email = input.email.toLowerCase();
        if (await db.user.findUnique({ where: { email } })) throw new ORPCError("CONFLICT", { message: "Email already registered" });
        const u = await db.user.create({ data: { email, name: input.name, passwordHash: hashPassword(input.password) } });
        return { token: await createSession(u.id), user: { id: u.id, email: u.email, name: u.name } };
      }),
    login: base.input(z.object({ email: z.string().email(), password: z.string() })).handler(async ({ input, context }) => {
      await limits.login(input.email.toLowerCase(), context.ip);
      const u = await db.user.findUnique({ where: { email: input.email.toLowerCase() } });
      if (!u || !verifyPassword(input.password, u.passwordHash)) throw new ORPCError("UNAUTHORIZED", { message: "Wrong email or password" });
      return { token: await createSession(u.id), user: { id: u.id, email: u.email, name: u.name } };
    }),
    me: authed.handler(async ({ context }) => { const u = await me(context.userId); return { id: u.id, email: u.email, name: u.name }; }),
  },

  skills: {
    list: authed.handler(async ({ context }) => {
      const u = await me(context.userId);
      const skills = await db.skill.findMany({
        where: { OR: [{ ownerId: context.userId }, { shares: { some: { recipientId: u.id } } }] },
        include: { owner: { select: { email: true } }, versions: { orderBy: { number: "desc" }, take: 1, select: { id: true, number: true, bodyJson: true, createdAt: true } } },
        orderBy: { createdAt: "desc" },
      });
      // "Needs attention": this user's most recent finished run of the skill ended failed or paused (stopped by hand does not count).
      const last = await db.run.findMany({ where: { userId: context.userId, status: { in: ["succeeded", "failed", "paused"] }, version: { skillId: { in: skills.map(s => s.id) } } }, orderBy: { startedAt: "desc" }, select: { status: true, startedAt: true, version: { select: { skillId: true } } }, take: 300 });
      const health = new Map<string, { status: string; at: Date }>();
      for (const r of last) if (!health.has(r.version.skillId)) health.set(r.version.skillId, { status: r.status, at: r.startedAt });
      return skills.map((s: (typeof skills)[number]) => { const h = health.get(s.id); return { id: s.id, name: s.name, owner: s.owner.email, mine: s.ownerId === context.userId, latest: s.versions[0] ?? null, attention: h && h.status !== "succeeded" ? { status: h.status, at: h.at } : null }; });
    }),
    get: authed.input(z.object({ id: z.string() })).handler(async ({ input, context }) => {
      const a = await access(input.id, context.userId);
      const versions = await db.skillVersion.findMany({ where: { skillId: input.id }, orderBy: { number: "desc" } });
      return { id: a.skill.id, name: a.skill.name, owner: a.owner, canEdit: a.canEdit, versions, shares: a.owner ? a.skill.shares : [] };
    }),
    validate: authed.input(z.object({ markdown: z.string() })).handler(({ input }) => { const r = parseSkill(input.markdown); return { ok: r.ok, issues: r.issues }; }),
    generate: authed.input(z.object({ events: z.array(RecordedEventSchema).max(500), useAi: z.boolean().default(true) })).handler(async ({ input, context }) => { await limits.generate(context.userId); return generateSkill(input.events, { useAi: input.useAi }); }),
    fillParams: authed.input(z.object({ request: z.string().max(500), params: z.array(z.object({ name: z.string(), type: z.string(), description: z.string(), options: z.array(z.string()).optional() })), today: z.string() }))
      .handler(async ({ input, context }) => { await limits.fill(context.userId); return fillParams(input.request, input.params, input.today); }),
    saveVersion: authed.input(z.object({ skillId: z.string().optional(), markdown: z.string(), note: z.string().optional(), baseVersion: z.number().int().optional() })).handler(async ({ input, context }) => {
      const r = parseSkill(input.markdown);
      if (!r.ok) throw new ORPCError("BAD_REQUEST", { message: "Invalid SKILL.md", data: r.issues });
      const { name } = r.skill.frontmatter;
      let skillId = input.skillId;
      if (skillId) await access(skillId, context.userId).then(a => { if (!a.canEdit) throw new ORPCError("FORBIDDEN"); });
      else {
        const s = await db.skill.upsert({ where: { ownerId_slug: { ownerId: context.userId, slug: name } }, update: {}, create: { ownerId: context.userId, slug: name, name } });
        skillId = s.id;
      }
      // The next number is allocated against the unique (skillId, number) key and retried when two saves race, so numbers never collide and none is lost.
      for (let attempt = 0; ; attempt++) {
        const last = await db.skillVersion.findFirst({ where: { skillId }, orderBy: { number: "desc" } });
        // An edit based on an older version than the newest would silently sit on top of someone else's work: refuse it and say which version is newer.
        if (input.baseVersion !== undefined && (last?.number ?? 0) !== input.baseVersion) throw new ORPCError("CONFLICT", { message: `Version ${last?.number} was saved after the one you started from (version ${input.baseVersion}).`, data: { latest: last?.number ?? 0 } });
        try {
          const v = await db.skillVersion.create({ data: { skillId, number: (last?.number ?? 0) + 1, markdown: input.markdown, bodyJson: r.skill.body as object, note: input.note } });
          return { skillId, versionId: v.id, number: v.number };
        } catch (e) {
          if ((e as { code?: string }).code !== "P2002" || attempt >= 8) throw e;           // unique violation: another save took this number
          if (input.baseVersion !== undefined) throw new ORPCError("CONFLICT", { message: "Another version was saved at the same moment. Reload and try again.", data: {} });
        }
      }
    }),
    share: authed.input(z.object({ skillId: z.string(), email: z.string().email(), canEdit: z.boolean().default(false) })).handler(async ({ input, context }) => {
      const a = await access(input.skillId, context.userId);
      if (!a.owner) throw new ORPCError("FORBIDDEN");
      // Sharing gives an existing account access; the email only finds that account. Nobody is invited by address, so there is nothing for a later registrant to claim.
      const email = input.email.toLowerCase();
      const rec = await db.user.findUnique({ where: { email } });
      if (!rec) throw new ORPCError("BAD_REQUEST", { message: "No ShowOnce account uses that email. Ask them to create one first, then share again." });
      if (rec.id === context.userId) throw new ORPCError("BAD_REQUEST", { message: "This skill is already yours." });
      return db.shareGrant.upsert({
        where: { skillId_recipientEmail: { skillId: input.skillId, recipientEmail: email } },
        update: { canEdit: input.canEdit, recipientId: rec.id }, create: { skillId: input.skillId, recipientEmail: email, recipientId: rec.id, canEdit: input.canEdit },
      });
    }),
    unshare: authed.input(z.object({ skillId: z.string(), email: z.string() })).handler(async ({ input, context }) => {
      const a = await access(input.skillId, context.userId);
      if (!a.owner) throw new ORPCError("FORBIDDEN");
      await db.shareGrant.deleteMany({ where: { skillId: input.skillId, recipientEmail: input.email.toLowerCase() } });
      return { ok: true };
    }),
    /** Owner: deletes the skill, all versions, shares and every user's runs of it (Run->SkillVersion has no cascade, so runs go first).
     *  Recipient: only removes their own share, i.e. "remove from my library"; the skill itself is untouched. */
    delete: authed.input(z.object({ id: z.string() })).handler(async ({ input, context }) => {
      const a = await access(input.id, context.userId);
      if (!a.owner) {
        await db.shareGrant.deleteMany({ where: { skillId: input.id, recipientId: context.userId } });
        return { removed: "share" as const };
      }
      await db.$transaction([
        db.run.deleteMany({ where: { version: { skillId: input.id } } }),   // RunStep rows cascade from Run
        db.skill.delete({ where: { id: input.id } }),                       // SkillVersion + ShareGrant cascade from Skill
      ]);
      return { removed: "skill" as const };
    }),
    getVersion: authed.input(z.object({ versionId: z.string() })).handler(async ({ input, context }) => {
      const v = await db.skillVersion.findUniqueOrThrow({ where: { id: input.versionId } });
      await access(v.skillId, context.userId);
      return v;
    }),
  },

  runs: {
    start: authed.input(z.object({ versionId: z.string(), inputs: z.record(z.string(), z.unknown()) })).handler(async ({ input, context }) => {
      const v = await db.skillVersion.findUniqueOrThrow({ where: { id: input.versionId } });
      await access(v.skillId, context.userId);
      await sweepStaleRuns(context.userId);
      return db.run.create({ data: { userId: context.userId, versionId: input.versionId, inputs: redactInputs(input.inputs) as object } });
    }),
    logStep: authed.input(z.object({
      runId: z.string(), index: z.number(), stepId: z.string(), action: z.string(),
      status: z.enum(["ok", "failed", "skipped", "awaiting_confirmation", "declined"]), detail: z.string().max(2000).optional(), checkpoint: z.unknown().optional(),
    })).handler(async ({ input, context }) => {
      await db.run.findFirstOrThrow({ where: { id: input.runId, userId: context.userId } });
      const { checkpoint, ...rest } = input;
      // The server is the last stop before storage: text that can carry page content is cleaned here whatever the client sent.
      const cps = Array.isArray(checkpoint) ? checkpoint.map(c => (c && typeof c === "object" ? { ...c, observed: typeof (c as { observed?: unknown }).observed === "string" ? redactForLog((c as { observed: string }).observed) : undefined } : c)) : checkpoint;
      return db.runStep.create({ data: { ...rest, detail: rest.detail === undefined ? undefined : redactForLog(rest.detail), checkpoint: (cps ?? undefined) as object | undefined } });
    }),
    finish: authed.input(z.object({ runId: z.string(), status: z.enum(["succeeded", "failed", "stopped", "interrupted", "paused"]) })).handler(async ({ input, context }) => {
      await db.run.findFirstOrThrow({ where: { id: input.runId, userId: context.userId } });
      return db.run.update({ where: { id: input.runId }, data: { status: input.status, finishedAt: new Date() } });
    }),
    forSkill: authed.input(z.object({ skillId: z.string() })).handler(async ({ input, context }) => {
      await access(input.skillId, context.userId);
      await sweepStaleRuns(context.userId);
      return db.run.findMany({ where: { version: { skillId: input.skillId }, userId: context.userId }, orderBy: { startedAt: "desc" }, take: 50, include: { version: { select: { number: true } } } });
    }),
    get: authed.input(z.object({ id: z.string() })).handler(async ({ input, context }) => {
      await sweepStaleRuns(context.userId);
      return db.run.findFirstOrThrow({ where: { id: input.id, userId: context.userId }, include: { steps: { orderBy: { index: "asc" } }, version: { select: { number: true, skillId: true } } } });
    }),
  },
};
export type Router = typeof router;
