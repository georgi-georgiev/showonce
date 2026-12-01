export type Tone = "default" | "ok" | "hold" | "bad" | "rec";
/** Run/step status -> badge tone. Same mapping everywhere so colour always means the same thing. */
export const toneOf = (status: string): Tone =>
  status === "succeeded" || status === "ok" ? "ok"
  : status === "failed" || status === "declined" ? "bad"
  : status === "paused" || status === "running" || status === "interrupted" || status === "awaiting_confirmation" ? "hold"
  : "default";
