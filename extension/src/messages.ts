import type { RecordedEvent } from "@showonce/skill";
export type { RecordedEvent };

export type Rect = { x: number; y: number; w: number; h: number };
/** An element a failed lookup could stand for: the closest matches when nothing is found, or every match when there are several. */
export interface Cand { label: string; hint?: string; rect: Rect }
export type Resolved =
  | { t: "resolved"; ok: true; x: number; y: number; label: string; rect: Rect }
  | { t: "resolved"; ok: false; reason: "not_found" | "ambiguous" | "obscured"; detail: string; cands?: Cand[] };

export type ToContent =
  | { t: "record"; on: boolean }
  | { t: "ping" }
  | { t: "heading" }
  | { t: "loginwall" }
  | { t: "enterlabel" }
  | { t: "resolve"; target: unknown; params: Record<string, string> }
  | { t: "check"; assert: unknown; params: Record<string, string> }
  | { t: "selectOption"; target: unknown; value: string; params: Record<string, string> }
  | { t: "scroll"; dy: number }
  | { t: "hud"; show: HudInfo | null };

/** What the on-page indicator shows while a run is active. `rect` rings the element about to be acted on (viewport coordinates). */
export interface HudInfo { text: string; step: number; total: number; rect?: Rect; marks?: { n: number; rect: Rect }[]; tone?: "run" | "wait" }

export interface LogEntry {
  index: number; stepId: string; description: string;
  status: "running" | "ok" | "failed" | "awaiting_confirmation" | "declined" | "paused" | "skipped";
  detail?: string; checkpoints?: { id: string; description: string; passed: boolean; observed?: string; expected?: string }[];
}
/** The run is paused on a lookup it can offer a way out of: pick the closest element, or pick one of several. */
export interface Choice { kind: "near" | "ambiguous"; prompt: string; options: { label: string; hint?: string }[] }
/** A step that ran against a different element than the skill names; offered back as a new version. */
export interface Repair { stepId: string; description: string; was: string; now: string }
export interface RunState {
  status: "idle" | "running" | "awaiting_confirmation" | "paused" | "succeeded" | "failed" | "stopped" | "interrupted";
  skill?: string; runId?: string; total: number; log: LogEntry[];
  pending?: { description: string; risk: string; label?: string };
  /** The step already sent its input to the page when it paused: Retry only re-checks it, "Repeat the step" performs it again. */
  acted?: boolean;
  message?: string;
  choice?: Choice; repairs?: Repair[];
  /** Test run of an unsaved draft: not recorded in run history. */
  dry?: boolean;
}
