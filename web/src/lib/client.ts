"use client";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterClient } from "@orpc/server";
import type { Router } from "@/server/router";

export const getToken = () => (typeof window === "undefined" ? null : localStorage.getItem("showonce_token"));
export const setToken = (t: string | null) => (t ? localStorage.setItem("showonce_token", t) : localStorage.removeItem("showonce_token"));
export const client: RouterClient<Router> = createORPCClient(new RPCLink({
  url: () => `${window.location.origin}/rpc`,
  headers: () => { const t = getToken(); return t ? { authorization: `Bearer ${t}` } : {}; },
}));
