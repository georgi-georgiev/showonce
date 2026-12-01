import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterClient } from "@orpc/server";
import type { Router } from "../../web/src/server/router";

declare const process: { env: { API_URL: string } };
export const DEFAULT_API = process.env.API_URL;

export interface Config { apiUrl: string; token?: string; email?: string }
export async function getConfig(): Promise<Config> {
  const c = await chrome.storage.local.get(["apiUrl", "token", "email"]);
  return { apiUrl: (c.apiUrl as string) || DEFAULT_API, token: c.token as string | undefined, email: c.email as string | undefined };
}
export async function setConfig(c: Partial<Config>) { await chrome.storage.local.set(c); }
export async function clearToken() { await chrome.storage.local.remove(["token", "email"]); }

export async function api(): Promise<RouterClient<Router>> {
  const cfg = await getConfig();
  const link = new RPCLink({ url: `${cfg.apiUrl.replace(/\/$/, "")}/rpc`, headers: () => (cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}) });
  return createORPCClient<RouterClient<Router>>(link);
}
