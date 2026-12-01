import { ORPCError } from "@orpc/server";
import { db } from "./db";

/** Sliding-window counter kept in the database (serverless instances share nothing in memory). Counts the attempt, then refuses once `max` is reached. */
export async function hit(key: string, max: number, windowMs: number, message: string) {
  const since = new Date(Date.now() - windowMs);
  if ((await db.rateEvent.count({ where: { key, at: { gte: since } } })) >= max) throw new ORPCError("TOO_MANY_REQUESTS", { message });
  await db.rateEvent.create({ data: { key } });
  if (Math.random() < 0.02) await db.rateEvent.deleteMany({ where: { at: { lt: new Date(Date.now() - 2 * 864e5) } } }).catch(() => {});   // housekeeping
}
const num = (name: string, dflt: number) => { const n = Number(process.env[name]); return Number.isFinite(n) && n > 0 ? n : dflt; };
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const limits = {
  login: (email: string, ip?: string) => Promise.all([hit(`login:e:${email}`, 10, 15 * MIN, "Too many sign-in attempts for this address. Try again in a few minutes."), ip ? hit(`login:ip:${ip}`, 60, 15 * MIN, "Too many sign-in attempts. Try again in a few minutes.") : undefined]),
  register: (ip?: string) => hit(`register:ip:${ip ?? "unknown"}`, ip ? 10 : 100, HOUR, "Too many accounts created from this address. Try again later."),
  generate: (userId: string) => hit(`generate:${userId}`, num("LIMIT_GENERATE_DAY", 40), DAY, "Daily limit for building skills reached. Try again tomorrow."),
  fill: (userId: string) => hit(`fill:${userId}`, num("LIMIT_FILL_DAY", 300), DAY, "Daily limit for describing a request in a sentence reached. Fill the fields by hand, or try again tomorrow."),
};
