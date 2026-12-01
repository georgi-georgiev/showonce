import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import { db } from "./db";

export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${scryptSync(pw, salt, 64).toString("hex")}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [, salt, hash] = stored.split("$");
  if (!salt || !hash) return false;
  const a = Buffer.from(hash, "hex"), b = scryptSync(pw, Buffer.from(salt, "hex"), 64);
  return a.length === b.length && timingSafeEqual(a, b);
}
const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.session.create({ data: { userId, tokenHash: sha(token), expiresAt: new Date(Date.now() + 30 * 864e5) } });
  return token;
}
export async function userIdFromToken(token: string | null | undefined): Promise<string | null> {
  if (!token) return null;
  const s = await db.session.findUnique({ where: { tokenHash: sha(token) } });
  return s && s.expiresAt > new Date() ? s.userId : null;
}
