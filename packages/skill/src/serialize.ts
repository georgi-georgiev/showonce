import YAML from "yaml";
import type { ParsedSkill } from "./parse";

/**
 * Inverse of parseSkill: turns an edited ParsedSkill back into SKILL.md text.
 * The guided editor in the web app edits the parsed body and calls this; callers must still run parseSkill on the result before saving.
 */
export function serializeSkill(s: Pick<ParsedSkill, "frontmatter" | "instructions" | "body">): string {
  const fm = YAML.stringify({ name: s.frontmatter.name, description: s.frontmatter.description }, { lineWidth: 0 }).trimEnd();
  const body = YAML.stringify(s.body, { lineWidth: 0 }).trimEnd();
  const prose = s.instructions.trim();
  return `---\n${fm}\n---\n\n${prose ? prose + "\n\n" : ""}\`\`\`yaml skill\n${body}\n\`\`\`\n`;
}
