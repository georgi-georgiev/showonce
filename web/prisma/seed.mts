import { PrismaClient } from "@prisma/client";
import { readFileSync } from "node:fs";
import { hashPassword } from "../src/server/auth";
import { parseSkill } from "@showonce/skill";

const db = new PrismaClient();
const email = process.env.TEST_EMAIL ?? "reviewer@showonce.dev";
const password = process.env.TEST_PASSWORD ?? "showonce-review-2025";
const u = await db.user.upsert({ where: { email }, update: {}, create: { email, name: "Reviewer", passwordHash: hashPassword(password) } });
// Second account for trying out sharing by hand (dev only; change or delete it before a real deploy).
const email2 = process.env.TEST_EMAIL_2 ?? "second@showonce.dev";
const password2 = process.env.TEST_PASSWORD_2 ?? "showonce-second-2025";
await db.user.upsert({ where: { email: email2 }, update: {}, create: { email: email2, name: "Second reviewer", passwordHash: hashPassword(password2) } });
// `--users-only` skips the example skill, so re-running does not bring back a skill that was deleted on purpose.
if (process.argv.includes("--users-only")) { console.log(`seeded ${email}, ${email2} (users only)`); await db.$disconnect(); process.exit(0); }
const md = readFileSync(new URL("../../packages/skill/examples/open-library-search.SKILL.md", import.meta.url), "utf8");
const r = parseSkill(md);
if (r.ok) {
  const s = await db.skill.upsert({ where: { ownerId_slug: { ownerId: u.id, slug: r.skill.frontmatter.name } }, update: {}, create: { ownerId: u.id, slug: r.skill.frontmatter.name, name: r.skill.frontmatter.name } });
  if (!(await db.skillVersion.findFirst({ where: { skillId: s.id } })))
    await db.skillVersion.create({ data: { skillId: s.id, number: 1, markdown: md, bodyJson: r.skill.body as object, note: "seed example" } });
}
console.log(`seeded ${email}`);
await db.$disconnect();
