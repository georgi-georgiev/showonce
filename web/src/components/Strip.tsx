import { cn } from "@/lib/utils";

type Body = { steps?: { id: string; action: string; description?: string; risk?: string }[]; checkpoints?: { after: string; description?: string }[] };
const sizes = {
  md: { gap: "gap-1", w: "w-[7px]", dot: "size-[6px]", h: { navigate: "h-4", type: "h-8", other: "h-6" } },
  lg: { gap: "gap-2", w: "w-3", dot: "size-2", h: { navigate: "h-8", type: "h-16", other: "h-12" } },
};

/** The skill drawn as its own shape: one tick per step, a green mark under steps that have a checkpoint, red ticks for risky steps. */
export function Strip({ body, className, size = "md", caption = false }: { body: unknown; className?: string; size?: keyof typeof sizes; caption?: boolean }) {
  const b = (body ?? {}) as Body; const steps = b.steps ?? []; const cps = new Set((b.checkpoints ?? []).map(c => c.after));
  if (!steps.length) return null;
  const z = sizes[size]; const label = `${steps.length} steps, ${cps.size} checkpoints`;
  const tip = "Each bar is one step: tall = typing, short grey = page load, red = risky. A green dot marks a checkpoint that verifies the result.";
  const strip = (
    <div role="img" aria-label={label} className={cn("flex items-end", z.gap)}>
      {steps.map((s, i) => {
        const risky = s.risk && s.risk !== "none";
        const tone = risky ? "bg-tally" : s.action === "navigate" ? "bg-muted-foreground/45" : "bg-foreground";
        const h = s.action === "navigate" ? z.h.navigate : s.action === "type" ? z.h.type : z.h.other;
        return (
          <span key={s.id} className={cn("flex flex-col items-center", z.gap)}>
            <span className={cn("strip-tick rounded-[2px]", z.w, tone, h)} style={{ animationDelay: `${i * 35}ms` }} />
            <span className={cn("rounded-full", z.dot, cps.has(s.id) ? "bg-cue" : "bg-transparent")} />
          </span>
        );
      })}
    </div>
  );
  return (
    <div title={tip} className={cn("flex flex-col items-end gap-1.5", className)}>
      {strip}
      {caption && <span className="text-xs text-muted-foreground">{steps.length} steps, {cps.size} {cps.size === 1 ? "checkpoint" : "checkpoints"}</span>}
    </div>
  );
}
