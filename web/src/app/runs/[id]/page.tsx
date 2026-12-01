"use client";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import { client } from "@/lib/client";
import { useAuth } from "@/lib/useAuth";
import { toneOf } from "@/lib/status";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/card";

type Run = Awaited<ReturnType<typeof client.runs.get>>;
type Cp = { id: string; description: string; passed: boolean; observed?: string };
const node = { ok: "bg-foreground", failed: "bg-destructive", declined: "bg-destructive", skipped: "bg-muted-foreground/40", awaiting_confirmation: "bg-hold" } as const;

export default function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params); const user = useAuth(); const [r, setR] = useState<Run | null>(null);
  useEffect(() => { if (user) client.runs.get({ id }).then(setR); }, [user, id]);
  if (!r) return <p className="text-muted-foreground">Loading run…</p>;
  const inputs = Object.entries(r.inputs as Record<string, unknown>);
  return (
    <div>
      <Link href={`/skills/${r.version.skillId}`} className="text-sm text-muted-foreground hover:text-foreground">Back to skill</Link>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-semibold">Run</h1>
        <Badge tone={toneOf(r.status)}>{r.status}</Badge><Badge>v{r.version.number}</Badge>
      </div>
      {inputs.length > 0 && (
        <dl className="mt-5 grid max-w-xl grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          {inputs.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="font-mono">{String(v)}</dd></div>)}
        </dl>
      )}

      <ol className="mt-8 border-t border-border pt-6">
        {r.steps.map((s, i) => {
          const cps = Array.isArray(s.checkpoint) ? (s.checkpoint as Cp[]) : [];
          return (
            <li key={s.id} className="relative grid grid-cols-[28px_1fr] gap-x-3 pb-6 last:pb-0">
              {i < r.steps.length - 1 && <span aria-hidden className="absolute left-[9px] top-5 bottom-0 w-px bg-border" />}
              <span aria-hidden className={cn("relative z-10 mt-1.5 size-[19px] rounded-full border-4 border-background", node[s.status as keyof typeof node] ?? "bg-foreground")} />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">Step {s.index + 1}</span><span className="font-mono text-xs text-muted-foreground">{s.stepId}</span>
                  <Badge tone={toneOf(s.status)}>{s.status.replace("_", " ")}</Badge>
                </div>
                {s.detail && <p className="mt-0.5 text-sm text-muted-foreground">{s.detail}</p>}
                {cps.map(c => (
                  <p key={c.id} className={cn("mt-1 flex items-start gap-2 text-sm", c.passed ? "text-cue" : "text-destructive")}>
                    <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", c.passed ? "bg-cue" : "bg-destructive")} />
                    <span><span className="sr-only">{c.passed ? "Checkpoint passed: " : "Checkpoint failed: "}</span>{c.description}{!c.passed && <span className="text-muted-foreground">. Observed {c.observed}</span>}</span>
                  </p>))}
              </div>
            </li>);
        })}
        {r.steps.length === 0 && <p className="text-muted-foreground">No steps were logged for this run.</p>}
      </ol>
    </div>
  );
}
