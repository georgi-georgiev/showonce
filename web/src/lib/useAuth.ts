"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { client, getToken } from "./client";

export function useAuth() {
  const router = useRouter();
  const [user, setUser] = useState<{ id: string; email: string } | null>(null);
  useEffect(() => {
    if (!getToken()) return void router.replace("/login");
    client.auth.me().then(setUser).catch(() => router.replace("/login"));
  }, [router]);
  return user;
}
