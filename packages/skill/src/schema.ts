import { z } from "zod";

/** Typed input a run can vary. Values are NEVER hardcoded in steps; steps reference {{name}}. */
export const ParamSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]*$/),
  type: z.enum(["string", "number", "date", "month", "enum", "boolean"]),
  description: z.string(),
  required: z.boolean().default(true),
  default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  options: z.array(z.string()).optional(),      // for enum
  example: z.string().optional(),               // value seen in the recording (shown to user, never used as default)
  secret: z.literal(false).default(false),      // secrets are not parameters; they are never captured
});

/** How to find an element again. Ordered by stability; the resolver tries them top to bottom. */
export const TargetSchema = z.object({
  role: z.string().optional(),                  // ARIA role (button, link, textbox, ...)
  name: z.string().optional(),                  // accessible name; may contain {{param}}
  aka: z.array(z.string()).max(4).optional(),   // other names the element carried when recorded (aria-label, title, placeholder, visible text); tried only when `name` finds nothing
  text: z.string().optional(),                  // visible text
  section: z.string().optional(),               // accessible name/heading of the enclosing landmark/region
  testId: z.string().optional(),
  href: z.string().optional(),                  // links: path PREFIX of the link target (e.g. "/works/"); never a full URL or record id
  css: z.string().optional(),                   // last resort
  nth: z.number().int().min(0).optional(),      // disambiguation only when evidence says so
});

export const Risk = z.enum(["none", "destructive", "payment"]);

export const StepSchema = z.object({
  id: z.string(),
  action: z.enum(["navigate", "click", "type", "select", "press", "wait", "scroll"]),
  description: z.string(),                      // human-readable, shown in the run timeline
  target: TargetSchema.optional(),
  url: z.string().optional(),                   // navigate; may contain {{param}}
  value: z.string().optional(),                 // type/select/press; may contain {{param}}
  when: z.string().optional(),                  // name of a boolean param: the step runs only when it is true (true/yes/1/on), otherwise it is skipped
  optional: z.boolean().optional(),             // click only: skipped (not paused) when its target is not on this page layout; ambiguous/obscured still pause
  risk: Risk.default("none"),                   // destructive/payment => explicit confirmation, enforced by the runner
});

export const CheckpointSchema = z.object({
  id: z.string(),
  after: z.string(),                            // step id
  description: z.string(),
  assert: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("url_matches"), pattern: z.string() }),
    z.object({ kind: z.literal("text_visible"), text: z.string() }),
    z.object({ kind: z.literal("element_exists"), target: TargetSchema }),
  ]),
  timeoutMs: z.number().int().default(8000),
});

export const SkillBodySchema = z.object({
  version: z.literal(1),
  allowedOrigins: z.array(z.string().url()).min(1),
  params: z.array(ParamSchema),
  steps: z.array(StepSchema).min(1),
  checkpoints: z.array(CheckpointSchema).default([]),
});

export const FrontmatterSchema = z.object({
  name: z.string().regex(/^[a-z0-9-]+$/),
  description: z.string().min(10),
});

export type Param = z.infer<typeof ParamSchema>;
export type Step = z.infer<typeof StepSchema>;
export type Target = z.infer<typeof TargetSchema>;
export type SkillBody = z.infer<typeof SkillBodySchema>;
export type Frontmatter = z.infer<typeof FrontmatterSchema>;
