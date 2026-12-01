import { RPCHandler } from "@orpc/server/fetch";
import { router } from "@/server/router";
import { userIdFromToken } from "@/server/auth";

const handler = new RPCHandler(router);

async function handle(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer /i, "");
  const { response } = await handler.handle(req, { prefix: "/rpc", context: { userId: await userIdFromToken(token), ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined, origin: new URL(req.url).origin } });
  return response ?? new Response("Not found", { status: 404 });
}
export { handle as GET, handle as POST };
