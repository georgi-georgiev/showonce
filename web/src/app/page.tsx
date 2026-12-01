"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { client, setToken } from "@/lib/client";
import { useAuth } from "@/lib/useAuth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/card";
import { Strip } from "@/components/Strip";

type Skill = Awaited<ReturnType<typeof client.skills.list>>[number];
const paramsOf = (s: Skill) => ((s.latest?.bodyJson as { params?: { name: string }[] } | undefined)?.params ?? []).map(p => p.name);

export default function Library() {
  const user = useAuth(); const router = useRouter();
  const [skills, setSkills] = useState<Skill[] | null>(null);
  useEffect(() => { if (user) client.skills.list().then(setSkills); }, [user]);
  const remove = async (s: Skill) => {
    const msg = s.mine ? `Delete "${s.name}" with all versions, shares and run history? This cannot be undone.` : `Remove "${s.name}" from your library? The owner keeps it.`;
    if (!window.confirm(msg)) return;
    try { await client.skills.delete({ id: s.id }); setSkills(l => l?.filter(x => x.id !== s.id) ?? l); } catch (e) { window.alert((e as Error).message); }
  };
  if (!user) return null;
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-semibold">Library</h1>
          <p className="mt-1 max-w-prose text-muted-foreground">Skills you recorded or that others shared with you. Record new ones from the extension.</p>
        </div>
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          {user.email}
          <Button variant="outline" onClick={() => { setToken(null); router.replace("/login"); }}>Log out</Button>
        </div>
      </div>

      <div className="mt-8 border-t border-border">
        {skills === null && <p className="py-8 text-muted-foreground">Loading skills…</p>}
        {skills?.length === 0 && (
          <div className="py-12">
            <p className="font-display text-xl font-semibold">Nothing recorded yet</p>
            <p className="mt-1 max-w-prose text-muted-foreground">Open the ShowOnce extension, press Record, and do the task once. The skill shows up here.</p>
          </div>
        )}
        {skills?.map(s => {
          const ps = paramsOf(s);
          return (
            <div key={s.id} className="grid items-center gap-x-6 gap-y-3 border-b border-border py-5 md:grid-cols-[1fr_auto_auto]">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/skills/${s.id}`} className="font-display text-lg font-semibold underline-offset-4 hover:underline">{s.name}</Link>
                  <Badge>v{s.latest?.number ?? "?"}</Badge>
                  {!s.mine && <Badge>Shared by {s.owner}</Badge>}
                  {s.attention && <span data-attention className="rounded-full border border-hold px-2 py-0.5 text-xs text-hold" title="Your last run of this skill did not finish. The site may have changed.">Needs attention: last run {s.attention.status}</span>}
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{ps.length ? <>Takes {ps.join(", ")}</> : "Takes no inputs"}</p>
              </div>
              <Strip body={s.latest?.bodyJson} caption />
              <Button variant="danger" onClick={() => remove(s)} aria-label={`${s.mine ? "Delete" : "Remove"} ${s.name}`}>{s.mine ? "Delete" : "Remove"}</Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
