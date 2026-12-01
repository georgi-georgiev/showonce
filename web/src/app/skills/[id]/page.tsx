"use client";
import Link from "next/link";
import { use, useCallback, useEffect, useMemo, useState } from "react";
import { parseSkill, serializeSkill } from "@showonce/skill";
import { client } from "@/lib/client";
import { useAuth } from "@/lib/useAuth";
import { toneOf } from "@/lib/status";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/card";
import { Strip } from "@/components/Strip";
import { GuidedEditor } from "@/components/GuidedEditor";

type Detail = Awaited<ReturnType<typeof client.skills.get>>;
type Runs = Awaited<ReturnType<typeof client.runs.forSkill>>;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="border-t border-border pt-4"><h2 className="mb-3 text-base font-semibold">{title}</h2>{children}</section>;
}

export default function SkillPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const user = useAuth();
  const [d, setD] = useState<Detail | null>(null); const [runs, setRuns] = useState<Runs>([]);
  const [md, setMd] = useState(""); const [note, setNote] = useState(""); const [email, setEmail] = useState(""); const [canEdit, setCanEdit] = useState(false);
  const [seen, setSeen] = useState<number | undefined>(undefined); const [msg, setMsg] = useState(""); const [shareMsg, setShareMsg] = useState(""); const [tab, setTab] = useState<"guided" | "file">("guided"); const [viewId, setViewId] = useState<string | null>(null); const [checkMsg, setCheckMsg] = useState("");   // null = latest version
  const load = useCallback(async () => {
    const x = await client.skills.get({ id }); setD(x); setMd(m => m || x.versions[0]?.markdown || ""); setSeen(x.versions[0]?.number);
    setRuns(await client.runs.forSkill({ skillId: id }));
  }, [id]);
  useEffect(() => { if (user) load().catch(e => setMsg(String(e.message))); }, [user, load]);
  const result = useMemo(() => parseSkill(md), [md]);          // live validation in the browser, same code as the server and runner
  if (!user || !d) return <p className="text-muted-foreground">Loading skill…</p>;
  const save = async () => { try { const r = await client.skills.saveVersion({ skillId: id, markdown: md, note: note || undefined, baseVersion: seen }); setMsg(`Saved v${r.number}`); setNote(""); setViewId(null); await load(); }
    catch (e) {
      const latest = (e as { data?: { latest?: number } }).data?.latest;
      if ((e as { code?: string }).code === "CONFLICT" && latest) { setSeen(latest); const x = await client.skills.get({ id }); setD(x); setMsg(`Not saved: version ${latest} was saved by someone else after you opened this page. It now shows in the history. Save again to put your text on top of it.`); }
      else setMsg((e as Error).message);
    } };
  const share = async () => { try { const to = email; await client.skills.share({ skillId: id, email, canEdit }); setEmail(""); setShareMsg(`Shared with ${to}`); await load(); } catch (e) { setShareMsg((e as Error).message); } };
  const latest = d.versions[0];
  // Validation already runs on every keystroke; Check re-reads the result and jumps to the first problem on the page.
  const check = () => {
    const first = document.querySelector('[data-issue="error"]');
    if (!result.ok) { setCheckMsg(`${result.issues.length} problem${result.issues.length > 1 ? "s" : ""} to fix.`); if (first) first.scrollIntoView({ behavior: "smooth", block: "center" }); else setTab("file"); return; }
    const b = result.skill.body; setCheckMsg(`No problems: ${b.steps.length} steps, ${b.checkpoints.length} checks, ${b.params.length} inputs.`);
  };
  const viewed = d.versions.find(v => v.id === viewId) ?? latest;
  const edited = md !== viewed?.markdown;
  const pick = (v: typeof latest) => { if (edited && !window.confirm("Discard your unsaved changes?")) return; setViewId(v.id === latest.id ? null : v.id); setMd(v.markdown); };
  return (
    <div>
      <Link href="/" className="text-sm text-muted-foreground hover:text-foreground">Back to library</Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">{d.name}</h1>
          <div className="mt-2 flex items-center gap-2"><Badge>{viewed.id === latest.id ? `v${latest.number}` : `Viewing v${viewed.number}`}</Badge>{edited && <Badge tone="hold">Unsaved changes</Badge>}<Badge tone={result.ok ? "ok" : "bad"}>{result.ok ? "Valid" : `${result.issues.length} problem${result.issues.length > 1 ? "s" : ""}`}</Badge>{viewed.id !== latest.id && <button className="text-sm text-muted-foreground underline-offset-2 hover:underline" onClick={() => pick(latest)}>Back to latest</button>}{!d.canEdit && <Badge>Read only</Badge>}</div>
        </div>
        <Strip body={result.ok ? result.skill.body : latest?.bodyJson} caption />
      </div>

      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_300px]">
        <div>
          <div role="tablist" aria-label="Editor view" className="mb-5 inline-flex rounded-md border border-border p-0.5 text-sm">
            {([["guided", "Guided"], ["file", "SKILL.md"]] as const).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={cn("rounded-[4px] px-3 py-1", tab === k ? "bg-foreground text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{label}</button>))}
          </div>
          {tab === "guided" ? (
            (result.ok ? result.skill : result.draft)
              ? <GuidedEditor skill={(result.ok ? result.skill : result.draft)!} issues={result.issues} readOnly={!d.canEdit} onChange={s => setMd(serializeSkill(s))} />
              : <p className="rounded-md border border-border p-4 text-sm text-muted-foreground">The file has errors, so the guided view can't show it. Fix them in the SKILL.md tab (see the box on the right).</p>
          ) : (
            <>
              <label htmlFor="md" className="mb-1 block text-sm font-medium">SKILL.md</label>
              <p className="mb-2 text-sm text-muted-foreground">This is the file that is stored. The Guided tab edits the same data, so you can switch at any time.</p>
              <Textarea id="md" rows={26} value={md} readOnly={!d.canEdit} onChange={e => setMd(e.target.value)} spellCheck={false} />
            </>
          )}
        </div>

        <aside className="space-y-6">
<div className="space-y-3 lg:sticky lg:top-4 lg:z-10 lg:bg-background lg:pb-2">
          <div role="status" className={cn("rounded-md border px-3 py-2 text-sm", result.ok ? "border-cue/40 bg-cue/10 text-cue" : "border-destructive/40 bg-destructive/10 text-destructive")}>
            {result.ok
              ? <>Valid{result.issues.length ? <span className="text-muted-foreground"> ({result.issues.map(i => i.message).join("; ")})</span> : null}</>
              : <><b className="font-semibold">Fix before saving</b><ul className="mt-1 list-disc pl-4">{result.issues.map((i, k) => <li key={k}><code className="font-mono text-xs">{i.path}</code> {i.message}</li>)}</ul></>}
          </div>

          {d.canEdit && (
            <div className="space-y-2">
              <Input placeholder="What changed? (optional)" aria-label="Change note" value={note} onChange={e => setNote(e.target.value)} />
              <Button className="w-full" disabled={!result.ok} onClick={save}>Save new version</Button>
              {msg && <p role="status" className="text-sm text-muted-foreground">{msg}</p>}
            </div>
          )}
          <Button variant="outline" className="w-full" onClick={check}>Check</Button>
          {checkMsg && <p role="status" className="text-sm text-muted-foreground">{checkMsg}</p>}
          </div>

          <Section title="Versions">
            <div className="flex flex-wrap gap-1.5">
              {d.versions.map(v => (
                <button key={v.id} onClick={() => pick(v)} aria-pressed={v.id === viewed.id} title={v.note ?? undefined}
                  className={cn("rounded-[4px] border px-2 py-0.5 text-sm hover:border-foreground/50", v.id === viewed.id ? "border-foreground bg-foreground text-primary-foreground" : "border-border")}>v{v.number}</button>))}
            </div>
          </Section>

          {d.owner && (
            <Section title="Share">
              <div className="space-y-2">
                <Input type="email" placeholder="recipient@email.com" aria-label="Recipient email" value={email} onChange={e => setEmail(e.target.value)} />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--ink)]" checked={canEdit} onChange={e => setCanEdit(e.target.checked)} /> Can edit</label>
                <Button variant="outline" className="w-full" disabled={!email} onClick={share}>Share</Button>
                {shareMsg && <p role="status" className="text-sm text-muted-foreground">{shareMsg}</p>}
              </div>
              <ul className="mt-3 divide-y divide-border text-sm">
                {d.shares.map(s => (
                  <li key={s.id} className="flex items-center justify-between py-1.5">
                    <span className="min-w-0 truncate">{s.recipientEmail} {s.canEdit && <Badge>Edit</Badge>}</span>
                    <Button variant="ghost" className="h-7 px-2" onClick={async () => { await client.skills.unshare({ skillId: id, email: s.recipientEmail }); load(); }}>Remove</Button>
                  </li>))}
              </ul>
            </Section>
          )}

          <Section title="Your runs">
            {runs.length === 0 && <p className="text-sm text-muted-foreground">No runs yet. Pick this skill in the extension’s Library tab to run it.</p>}
            <ul className="divide-y divide-border text-sm">
              {runs.map(r => (
                <li key={r.id} className="py-2">
                  <Link className="font-medium hover:underline" href={`/runs/${r.id}`}>{new Date(r.startedAt).toLocaleString()}</Link>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5"><Badge tone={toneOf(r.status)}>{r.status}</Badge><Badge>v{r.version.number}</Badge></div>
                  <p className="mt-1 truncate font-mono text-xs text-muted-foreground">{Object.entries(r.inputs as Record<string, unknown>).map(([k, v]) => `${k}=${String(v)}`).join("  ")}</p>
                </li>))}
            </ul>
          </Section>
        </aside>
      </div>
    </div>
  );
}
