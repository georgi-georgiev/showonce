"use client";
import { useState } from "react";
import { lintSkill, PARAM_TYPES as TYPES, RISK_LABELS as RISKS, STEP_KINDS as KINDS, ROLES, targetText, assertText, assertValue, uses, issuesFor as issuesForItem, addParam, addStep, addCheck, anchorSteps, canRemoveOrigin, moveStep, needsRiskConfirm, paramNameError, parseOrigin, removeCheck, removeParam, removeStep as removeStepAt, setCheck, setCheckValue, setDescription, setParam as setParamAt, setStep as setStepAt, type Doc, type Check, type StepKind, type Param, type Step, type Issue } from "@showonce/skill";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/card";

type Skill = Doc;

const field = "h-9 rounded-[5px] border border-border bg-surface px-2 text-sm outline-none focus:border-foreground disabled:opacity-60";

/** Friendly editor over the same data as SKILL.md. It edits the parsed skill; the page serialises it back and re-validates with parseSkill. */
export function GuidedEditor({ skill, readOnly, issues = [], onChange }: { skill: Skill; readOnly: boolean; issues?: Issue[]; onChange: (s: Skill) => void }) {
  const { body } = skill;
  const issuesFor = (kind: "params" | "steps" | "checkpoints", key: string, index: number) => issuesForItem(issues, kind, key, index);
  const [open, setOpen] = useState<string | null>(null);
  const lint = lintSkill(body);                                   // advisory: weak checks never block saving
  const lintFor = (id: string) => lint.filter(l => l.path === `checkpoints.${id}`);
  const lintAll = lint.filter(l => l.path === "checkpoints");
  const set = (b: Partial<Skill["body"]>) => onChange({ ...skill, body: { ...body, ...b } });
  const setParam = (i: number, p: Partial<Param>) => onChange(setParamAt(skill, i, p));
  const setStep = (i: number, p: Partial<Step>) => onChange(setStepAt(skill, i, p));
  const move = (i: number, d: -1 | 1) => onChange(moveStep(skill, i, d));
  const booleans = body.params.filter(p => p.type === "boolean");

  const setRisk = (i: number, risk: Step["risk"]) => {
    const was = body.steps[i].risk;
    if (needsRiskConfirm(was, risk) && !window.confirm(`This step is marked "${RISKS[was]}", so the runner asks you to confirm before it clicks. Remove that safety check?`)) return;
    setStep(i, { risk });
  };
  const removeStep = (i: number) => {
    const r = removeStepAt(skill, i);
    const msg = `Delete this step?${r.removedChecks ? ` ${r.removedChecks} check${r.removedChecks > 1 ? "s" : ""} that run after it will be deleted too.` : ""}`;
    if (!window.confirm(msg)) return;
    onChange(r.doc);
  };

  return (
    <div className="space-y-10">
      <section className="space-y-3">
        <div>
          <label htmlFor="g-name" className="mb-1 block text-sm font-medium">Name</label>
          <Input id="g-name" value={skill.frontmatter.name} readOnly disabled title="The name is fixed once a skill exists" />
        </div>
        <div>
          <label htmlFor="g-desc" className="mb-1 block text-sm font-medium">What it does</label>
          <Input id="g-desc" value={skill.frontmatter.description} disabled={readOnly} onChange={e => onChange(setDescription(skill, e.target.value))} />
        </div>
      </section>

      <Sites body={body} readOnly={readOnly} onChange={allowedOrigins => set({ allowedOrigins })} />

      <section>
        <h2 className="text-base font-semibold">Inputs</h2>
        <p className="mb-3 text-sm text-muted-foreground">What you can change each time you run it.{!body.params.length && " This skill has none."}</p>
        <ul className="space-y-3">
          {body.params.map((p, i) => (
            <li key={p.name} className="rounded-md border border-border bg-surface p-3">
              <div className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-xs text-muted-foreground">{p.name}</code>
                <select aria-label={`Type of ${p.name}`} className={field} disabled={readOnly} value={p.type} onChange={e => setParam(i, { type: e.target.value as Param["type"] })}>
                  {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="size-4 accent-[var(--ink)]" disabled={readOnly} checked={p.required} onChange={e => setParam(i, { required: e.target.checked })} />Required</label>
                {uses(body, p.name) ? null : !readOnly && <Button variant="ghost" className="ml-auto h-7 px-2" onClick={() => onChange(removeParam(skill, i))}>Remove unused</Button>}
              </div>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <Input aria-label={`Label for ${p.name}`} placeholder="Label shown when running" value={p.description} disabled={readOnly} onChange={e => setParam(i, { description: e.target.value })} />
                <Input aria-label={`Example for ${p.name}`} placeholder="Example value" value={p.example ?? ""} disabled={readOnly} onChange={e => setParam(i, { example: e.target.value || undefined })} />
              </div>
              {p.type === "enum" && (
                <Input key={(p.options ?? []).join("|")} className="mt-2" aria-label={`Choices for ${p.name}`} placeholder="Choices, separated by commas" disabled={readOnly}
                  defaultValue={(p.options ?? []).join(", ")} onBlur={e => setParam(i, { options: e.target.value.split(",").map(s => s.trim()).filter(Boolean) })} />
              )}
              <ItemIssues list={issuesFor("params", p.name, i)} />
            </li>))}
        </ul>
        {!readOnly && <AddInput skill={skill} onChange={onChange} />}
      </section>

      <section>
        <h2 className="text-base font-semibold">Steps</h2>
        <p className="mb-3 text-sm text-muted-foreground">What it does, in order. Words in <code className="font-mono text-xs">{"{{braces}}"}</code> are replaced by your input.</p>
        <ol className="space-y-2">
          {body.steps.map((s, i) => {
            const anchored = body.checkpoints.some(c => c.after === s.id);
            const showMore = open === s.id;
            return (
              <li key={s.id} className="rounded-md border border-border bg-surface p-3">
                <div className="flex items-start gap-2">
                  <span aria-hidden className="mt-1.5 w-5 shrink-0 text-right text-xs text-muted-foreground">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <Input aria-label={`Step ${i + 1} description`} value={s.description} disabled={readOnly} onChange={e => setStep(i, { description: e.target.value })} />
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                      <Badge>{s.action}</Badge>
                      <select aria-label={`Risk of step ${i + 1}`} className={cn(field, s.risk !== "none" && "border-hold/60 text-hold")} disabled={readOnly} value={s.risk} onChange={e => setRisk(i, e.target.value as Step["risk"])}>
                        {Object.entries(RISKS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                      {booleans.length > 0 && (
                        <label className="flex items-center gap-1.5">Only when
                          <select aria-label={`Condition of step ${i + 1}`} className={field} disabled={readOnly || anchored} value={s.when ?? ""} onChange={e => setStep(i, { when: e.target.value || undefined })}>
                            <option value="">always</option>
                            {booleans.map(b => <option key={b.name} value={b.name}>{b.description || b.name} is on</option>)}
                          </select>
                        </label>)}
                      {s.action === "click" && (
                        <label className={cn("flex items-center gap-1.5", anchored && "opacity-60")} title={anchored ? "A check runs after this step, so it can't be skipped" : "Skip instead of stopping when the button isn't on the page"}>
                          <input type="checkbox" className="size-4 accent-[var(--ink)]" disabled={readOnly || anchored} checked={!!s.optional} onChange={e => setStep(i, { optional: e.target.checked || undefined })} />Skip if not found
                        </label>)}
                      <button type="button" className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => setOpen(showMore ? null : s.id)}>{showMore ? "Hide how it finds this" : "Show how it finds this"}</button>
                    </div>
                    {showMore && <p className="mt-2 break-words rounded bg-muted/50 p-2 font-mono text-xs text-muted-foreground">{s.url ?? (targetText(s.target) || "No target")}{s.value ? ` · value: ${s.value}` : ""}</p>}
                  </div>
                  {!readOnly && (
                    <div className="flex shrink-0 flex-col">
                      <Button variant="ghost" className="h-7 px-2" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
                      <Button variant="ghost" className="h-7 px-2" aria-label={`Move step ${i + 1} down`} disabled={i === body.steps.length - 1} onClick={() => move(i, 1)}>↓</Button>
                      <Button variant="ghost" className="h-7 px-2" aria-label={`Delete step ${i + 1}`} disabled={body.steps.length === 1} onClick={() => removeStep(i)}>✕</Button>
                    </div>)}
                </div>
                <ItemIssues list={issuesFor("steps", s.id, i)} />
              </li>);
          })}
        </ol>
        {!readOnly && <AddStep skill={skill} onChange={onChange} />}
      </section>

      <section>
        <h2 className="text-base font-semibold">Checks</h2>
        <p className="mb-3 text-sm text-muted-foreground">The run stops and tells you if one of these isn't true.{!body.checkpoints.length && " This skill has none."}</p>
        {lintAll.map((l, k) => <p key={k} data-issue="weak-check" className="mb-2 text-sm text-hold">{l.message}</p>)}
        <ul className="space-y-2">
          {body.checkpoints.map((c, i) => {
            const at = body.steps.findIndex(s => s.id === c.after) + 1;
            return (
              <li key={c.id} className="flex items-start gap-2 rounded-md border border-border bg-surface p-3">
                <div className="min-w-0 flex-1">
                  <Input aria-label={`Check ${i + 1} description`} value={c.description} disabled={readOnly} onChange={e => onChange(setCheck(skill, i, { description: e.target.value }))} />
                  <p className="mt-1.5 text-sm text-muted-foreground">After step {at}: {assertText(c.assert)}</p>
                  {!readOnly && <Input className="mt-1.5 font-mono text-xs" aria-label={`Check ${i + 1} value`} title="What the check looks for. Use {{input}} to include an input; keep it loose if the site can redirect."
                    value={assertValue(c.assert)}
                    onChange={e => onChange(setCheckValue(skill, i, e.target.value))} />}
                  <ItemIssues list={issuesFor("checkpoints", c.id, i)} />
                  {lintFor(c.id).map((l, k) => <p key={k} data-issue="weak-check" className="mt-1.5 text-sm text-hold">Weak check: {l.message}</p>)}
                </div>
                {!readOnly && <Button variant="ghost" className="h-7 px-2" aria-label={`Delete check ${i + 1}`} onClick={() => onChange(removeCheck(skill, i))}>✕</Button>}
              </li>);
          })}
        </ul>
        {!readOnly && <AddCheck skill={skill} onChange={onChange} />}
      </section>
    </div>
  );
}

const tpl = (name: string) => `{{${name}}}`;

function Disclosure({ label, children }: { label: string; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!open) return <Button variant="outline" className="mt-3" onClick={() => setOpen(true)}>+ {label}</Button>;
  return <div className="mt-3 space-y-3 rounded-md border border-dashed border-border p-3">{children(() => setOpen(false))}<div className="text-right"><button type="button" className="text-sm text-muted-foreground hover:underline" onClick={() => setOpen(false)}>Cancel</button></div></div>;
}

function AddInput({ skill, onChange }: { skill: Skill; onChange: (s: Skill) => void }) {
  const existing = skill.body.params.map(p => p.name);
  const [name, setName] = useState(""); const [type, setType] = useState<Param["type"]>("string"); const [label, setLabel] = useState("");
  const err = paramNameError(name, existing);
  return (
    <Disclosure label="Add an input">{close => (
      <>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <Input aria-label="New input name" placeholder="name, e.g. city" value={name} onChange={e => setName(e.target.value.trim())} />
          <select aria-label="New input type" className={field} value={type} onChange={e => setType(e.target.value as Param["type"])}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </div>
        <Input aria-label="New input label" placeholder="Label shown when running" value={label} onChange={e => setLabel(e.target.value)} />
        {err && <p className="text-sm text-destructive">{err}</p>}
        <p className="text-sm text-muted-foreground">Then use it in a step by writing <code className="font-mono text-xs">{tpl(name || "name")}</code>{type === "boolean" ? ", or pick it under “Only when”" : ""}.</p>
        <Button disabled={!name || !!err} onClick={() => {
          const r = addParam(skill, { name, type, label }); if ("error" in r) return;
          onChange(r.doc); setName(""); setLabel(""); close();
        }}>Add input</Button>
      </>)}
    </Disclosure>);
}

type Kind = StepKind;

function AddStep({ skill, onChange }: { skill: Skill; onChange: (s: Skill) => void }) {
  const body = skill.body;
  const [kind, setKind] = useState<Kind>("click"); const [desc, setDesc] = useState(""); const [role, setRole] = useState("button"); const [tname, setTname] = useState("");
  const [value, setValue] = useState(""); const [url, setUrl] = useState(body.allowedOrigins[0] ?? "");
  const needsTarget = kind === "click" || kind === "type";
  const valueLabel = { type: "Text to type (use {{input}} for an input)", press: "Key, e.g. Enter", wait: "Milliseconds, e.g. 1000", scroll: "Pixels, e.g. 600" }[kind as "type"] ?? "";
  const ok = needsTarget ? !!tname && (kind !== "type" || !!value) : kind === "navigate" ? !!url : kind === "press" ? !!value : true;
  const reset = () => { setDesc(""); setTname(""); setValue(""); };
  return (
    <Disclosure label="Add a step">{close => (
      <>
        <p className="text-sm text-muted-foreground">Added at the end. Use the arrows to move it.</p>
        <select aria-label="New step type" className={field} value={kind} onChange={e => { setKind(e.target.value as Kind); setValue(""); }}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        {needsTarget && (
          <div className="grid gap-2 sm:grid-cols-[auto_1fr]">
            <select aria-label="Element type" className={field} value={role} onChange={e => setRole(e.target.value)}>{ROLES.map(r => <option key={r}>{r}</option>)}</select>
            <Input aria-label="Element name" placeholder="Its label on the page, e.g. Search" value={tname} onChange={e => setTname(e.target.value)} />
          </div>)}
        {kind === "navigate" && <Input aria-label="Page address" value={url} onChange={e => setUrl(e.target.value)} />}
        {kind !== "click" && kind !== "navigate" && <Input aria-label="Step value" placeholder={valueLabel} value={value} onChange={e => setValue(e.target.value)} />}
        <Input aria-label="New step description" placeholder="Description (optional)" value={desc} onChange={e => setDesc(e.target.value)} />
        <Button disabled={!ok} onClick={() => {
          onChange(addStep(skill, { kind, description: desc, role, name: tname, value, url }));
          reset(); close();
        }}>Add step</Button>
      </>)}
    </Disclosure>);
}

function AddCheck({ skill, onChange }: { skill: Skill; onChange: (s: Skill) => void }) {
  const body = skill.body;
  const anchors = anchorSteps(body);
  const [after, setAfter] = useState(anchors[anchors.length - 1]?.id ?? ""); const [kind, setKind] = useState<Check["assert"]["kind"]>("text_visible");
  const [text, setText] = useState(""); const [role, setRole] = useState("heading"); const [desc, setDesc] = useState("");
  const inputs = body.params.map(p => p.name);
  const ok = !!after && !!text;
  return (
    <Disclosure label="Add a check">{close => (
      <>
        <label className="flex flex-wrap items-center gap-2 text-sm">Check after
          <select aria-label="Check runs after" className={field} value={after} onChange={e => setAfter(e.target.value)}>
            {anchors.map(s => <option key={s.id} value={s.id}>{body.steps.indexOf(s) + 1}. {s.description.slice(0, 50)}</option>)}
          </select>
        </label>
        {anchors.length === 0 && <p className="text-sm text-destructive">Every step is conditional or skippable, so a check has nothing to attach to.</p>}
        <select aria-label="Check type" className={field} value={kind} onChange={e => { setKind(e.target.value as Check["assert"]["kind"]); setText(""); }}>
          <option value="text_visible">The page shows some text</option><option value="url_matches">The address contains…</option><option value="element_exists">An element exists</option>
        </select>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <Input aria-label="Check value" placeholder={kind === "text_visible" ? "Text, e.g. {{query}}" : kind === "url_matches" ? "Address part, e.g. /wiki/" : "Its label on the page"} value={text} onChange={e => setText(e.target.value)} />
          {kind === "element_exists"
            ? <select aria-label="Element type" className={field} value={role} onChange={e => setRole(e.target.value)}>{["heading", ...ROLES].map(r => <option key={r}>{r}</option>)}</select>
            : inputs.length > 0 && <select aria-label="Insert an input" className={field} value="" onChange={e => e.target.value && setText(t => t + tpl(e.target.value))}><option value="">Insert input…</option>{inputs.map(n => <option key={n}>{n}</option>)}</select>}
        </div>
        <Input aria-label="Check description" placeholder="Description (optional)" value={desc} onChange={e => setDesc(e.target.value)} />
        <Button disabled={!ok} onClick={() => {
          onChange(addCheck(skill, { after, kind, text, role, description: desc }));
          setText(""); setDesc(""); close();
        }}>Add check</Button>
      </>)}
    </Disclosure>);
}

/** Problems found by parseSkill, shown on the item they belong to. "Never used" is only a warning. */
function ItemIssues({ list }: { list: Issue[] }) {
  if (!list.length) return null;
  return (
    <ul className="mt-2 space-y-0.5 text-sm">
      {list.map((i, k) => {
        const warn = i.message.endsWith("never used");
        return <li key={k} data-issue={warn ? "warning" : "error"} className={warn ? "text-hold" : "text-destructive"}>{warn ? "Not used by any step yet" : i.message}</li>;
      })}
    </ul>);
}

/** The sites a run may open. The runner refuses to navigate anywhere else, so widening this is a deliberate act. */
function Sites({ body, readOnly, onChange }: { body: Skill["body"]; readOnly: boolean; onChange: (o: string[]) => void }) {
  const origins = body.allowedOrigins;
  const [val, setVal] = useState(""); const [err, setErr] = useState("");
  const add = () => {
    const r = parseOrigin(val, origins);
    if ("error" in r) { setErr(r.error); return; }
    if (!window.confirm(`Allow this skill to open pages on ${r.origin}? Runs will be able to go there.`)) return;
    onChange([...origins, r.origin]); setVal(""); setErr("");
  };
  return (
    <section>
      <h2 className="text-base font-semibold">Sites it may open</h2>
      <p className="mb-3 text-sm text-muted-foreground">A run can only open pages on these sites. Anything else makes it stop.</p>
      <ul className="flex flex-wrap gap-2">
        {origins.map(o => (
          <li key={o} className="flex items-center gap-1 rounded-md border border-border bg-surface py-1 pl-2.5 pr-1 font-mono text-xs">
            {o}
            {!readOnly && <button type="button" aria-label={`Remove ${o}`} disabled={!canRemoveOrigin(body, o).ok} title={(() => { const c = canRemoveOrigin(body, o); return c.ok ? undefined : c.reason; })()}
              className="rounded px-1.5 text-muted-foreground hover:text-foreground disabled:opacity-40" onClick={() => onChange(origins.filter(x => x !== o))}>✕</button>}
          </li>))}
      </ul>
      {!readOnly && (
        <div className="mt-3 flex gap-2">
          <Input aria-label="Add a site" placeholder="Add a site, e.g. en.wikipedia.org" value={val} onChange={e => { setVal(e.target.value); setErr(""); }} onKeyDown={e => e.key === "Enter" && add()} />
          <Button variant="outline" disabled={!val} onClick={add}>Add</Button>
        </div>)}
      {err && <p className="mt-1 text-sm text-destructive">{err}</p>}
    </section>);
}
