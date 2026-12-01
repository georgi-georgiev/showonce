"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { client, setToken } from "@/lib/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Strip } from "@/components/Strip";

// A sample skill shape, so the first screen already shows what a recording looks like.
const SAMPLE = {
  steps: [
    { id: "a", action: "navigate" }, { id: "b", action: "click" }, { id: "c", action: "type" }, { id: "d", action: "press" },
    { id: "e", action: "click" }, { id: "f", action: "click", risk: "payment" },
  ],
  checkpoints: [{ after: "d" }, { after: "e" }],
};

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [err, setErr] = useState("");
  async function go(kind: "login" | "register") {
    try { const r = await client.auth[kind]({ email, password }); setToken(r.token); router.replace("/"); }
    catch (e) { setErr((e as Error).message); }
  }
  return (
    <div className="grid items-center gap-12 py-10 md:grid-cols-[1.15fr_1fr] md:py-20">
      <section>
        <h1 className="max-w-[14ch] text-5xl font-semibold leading-[1.02] md:text-6xl">Show it once.</h1>
        <p className="mt-5 max-w-[34ch] text-lg text-muted-foreground">Record a browser task one time, then run it again with new inputs. It stops and asks when anything looks off.</p>
        <Strip body={SAMPLE} size="lg" className="mt-12" />
        <p className="mt-6 text-sm text-muted-foreground"><Link href="/how-it-works">See how it works</Link></p>
      </section>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); go("login"); }}>
        <label className="block space-y-1.5 text-sm font-medium">Email
          <Input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} />
        </label>
        <label className="block space-y-1.5 text-sm font-medium">Password
          <Input type="password" autoComplete="current-password" placeholder="At least 8 characters" value={password} onChange={e => setPassword(e.target.value)} />
        </label>
        {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        <div className="flex gap-2">
          <Button type="submit">Log in</Button>
          <Button type="button" variant="outline" onClick={() => go("register")}>Create account</Button>
        </div>
      </form>
    </div>
  );
}
