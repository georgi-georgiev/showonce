# AGENTS.md

Guidance for coding agents (Claude Code, Codex, Cursor…) working in this repo.

## Layout and commands
- pnpm workspaces: `packages/skill`, `extension`, `web`. Install once at the root: `pnpm install` (pnpm only; do not create package-lock.json).
- `pnpm test` (skill package self-test) and `pnpm typecheck` must pass before you finish. `pnpm build:ext` must succeed after extension changes.
- Tests: `pnpm test` (skill package, no DB) is the quick check. `pnpm test:web` (delete, share, versions/runs rules), `pnpm test:safety` (runner safety on a fixture site that counts what it receives), `pnpm test:e2e` (real Chrome + built extension: sign in, record, review/edit, Test it, save, Check, run twice with unseen inputs, confirmation gate) and `pnpm test:mutations` (resolver against a changing local page) write throwaway users/skills to the dev DB and clean up after themselves. The e2e tests also need `pnpm dev` running, network, a display, and `npx agent-browser@0.45.0 install` once. `pnpm test:all` runs everything. Touching access rules, the runner, the resolver or the review UI? Extend these, do not skip them. Set `E2E_SHOT=<dir>` to get panel screenshots from the e2e run.
- `web` needs `pnpm --filter web exec prisma generate` (needs network to Prisma's engine CDN) before `tsc`/`next build` type-check cleanly.
- The `extension/dist` folder is generated (and cleaned on every build). Never edit it. Rebuild with `pnpm build:ext`; use `API_URL=… pnpm zip:ext` only for releases, then rebuild for localhost.
- `web/.env` holds real credentials: never read, print, log or commit it, and never paste its values anywhere. There is no `.env.example`; the variables are listed in README.md.
- Do not commit, push, deploy or publish a release unless the user asked for it. Read `architecture.md` before changing the runner, the resolver or the skill format.

## Invariants (do not break; add a test when touching them)
1. **Trusted input only.** The runner never uses `element.click()` / `dispatchEvent` for clicks or typing. Clicks go: content script resolves + scrolls + hit-tests → service worker sends CDP `Input.dispatchMouseEvent`. The only deliberate exception is `<select>` (native popup), documented in `content.ts`.
2. **Cancellation before every dispatch.** Every function in `extension/src/input.ts` checks `isCancelled()`; new input paths must too. Stop must cancel pending waits and detach the debugger.
3. **No secrets captured, none sent to the LLM.** Password / `autocomplete=cc-*|one-time-code` / secret-looking fields are skipped in `content.ts`. No raw keystrokes or clipboard. Anything sent to a model goes through `sanitizeEvents` (allowlist) on the **server**; the API key never reaches the extension.
4. **Risk gate lives in the runner,** not only in the skill: `riskOf(label)` is applied to the live button text, so shared/edited skills cannot bypass confirmation. It covers every action kind (click, type, select, press Enter, navigate), and the approval is bound to the element that was shown: re-resolve after the answer and refuse if it changed.
5. **Ambiguity pauses.** Two matches or a failed checkpoint ⇒ visible pause with reason; never pick “the first one” unless the skill says `nth`.
6. **Skills are data, not code.** `SKILL.md` is the source of truth; always re-validate with `parseSkill` before saving (server) and before running (extension). Versions are immutable; runs pin a `versionId`.
7. **No hardcoded values in steps.** Recorded values live only in `params[].example`. The generator’s self-test enforces this.
8. **Never type passwords on target sites.** A sign-in wall pauses the run (`login_required`) and the person signs in themselves. Do not add credential automation for sites being driven.
9. **One set of editing rules.** How steps, inputs, checks and sites may be edited lives in `packages/skill/src/edit.ts`; the web `GuidedEditor` and the panel `review.ts` only render and call it. Never re-implement a rule in a UI. Validity always comes from `parseSkill` on the serialised skill.

10. **Retry never repeats a dispatched action.** Once a step has sent input, a pause offers "Check again" (checks only) and a separate "Repeat the step". One run at a time: claim the runner before the first `await`; Stop must win during startup and before any waiter exists.
11. **Shares bind to an account id, never to an address.** `share` requires an existing user; `access()` matches `recipientId`. Run history and logs never keep URL queries, headings or secret-looking values (server-side `redactForLog` / `redactInputs`).

## Conventions
- TypeScript strict. Prefer small pure functions in `packages/skill` (shared by extension, server, web).
- oRPC procedures live in `web/src/server/router.ts`; authorization goes through `access()`; never trust a client-sent user id.
- UI: shadcn-style components in `web/src/components/ui`. Extension panel is dependency-free DOM (`innerHTML` + `esc()`; always escape).
- MV3 service workers die when idle: keep state in `chrome.storage.session` (see `recorder.ts`) and don’t assume module globals persist, except during an active run (kept alive by a keepalive ping).
- Panel review: text fields update the draft without re-rendering (keeps focus and caret); only buttons and selects re-render. Advanced text applies only through the explicit Apply button.
- Keep docs honest: design decisions that outlive a change go in `decisions.md`, hard problems and their fixes in `difficulties.md`. The final report for submission is written by the human, not an agent.

## Testing on real sites
Target sites: Open Library (search → open book), Wiktionary (term → language section), GitHub public issues (filter by label/query). Each skill needs two inputs, one unseen in the recording. Record failures and fixes in `difficulties.md`.
