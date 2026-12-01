import * as React from "react";
import { cn } from "@/lib/utils";

/** A bordered working surface. Used sparingly: lists use hairline rows, not stacks of these. */
export const Card = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn("rounded-md border border-border bg-surface p-5", className)} {...p} />;
export const CardTitle = ({ className, ...p }: React.HTMLAttributes<HTMLHeadingElement>) => <h3 className={cn("mb-2 text-base font-semibold", className)} {...p} />;

const tones = {
  default: "border-border text-muted-foreground",
  ok: "border-cue/40 bg-cue/10 text-cue",
  hold: "border-hold/40 bg-hold/10 text-hold",
  bad: "border-destructive/40 bg-destructive/10 text-destructive",
  rec: "border-tally/40 bg-tally/10 text-tally",
} as const;
export const Badge = ({ className, tone = "default", ...p }: React.HTMLAttributes<HTMLSpanElement> & { tone?: keyof typeof tones }) =>
  <span className={cn("inline-flex items-center rounded-[4px] border px-1.5 py-px text-xs font-medium", tones[tone], className)} {...p} />;
