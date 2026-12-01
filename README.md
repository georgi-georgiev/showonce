# ShowOnce

Show a browser task **once**; get a reusable, parameterised skill; run it later with different inputs.

A Chrome extension records one demonstration. A backend turns it into a `SKILL.md` (name and description, instructions, and a validated block of typed inputs, steps and checks). You review and edit it in plain language, try it, save it, and an agent in the extension replays it step by step with **real (trusted) clicks**: a live timeline, confirmation before risky actions, pauses instead of guesses, and a Stop button that always works.

```
packages/skill   SKILL.md format: schema, parser/validator, generator, linter, shared editing rules, LLM-payload sanitizer
extension/       MV3 + TypeScript: content script (record/resolve/check), service worker (runner, CDP input), side panel
web/             Next.js + oRPC + Prisma/Postgres: auth, library, guided editor, versions, sharing, run history
architecture.md, decisions.md (what we chose and why), difficulties.md (hard problems and how they were solved)
docs/            DEPLOY.md
AGENTS.md        Conventions and invariants for coding agents (and humans)
```

## Install the extension (users)
Open the site's **/install** page (or the latest [GitHub release](https://github.com/georgi-georgiev/showonce/releases/latest)), download and unzip the ZIP, then Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → pick the unzipped folder. Click the toolbar icon to open the side panel and sign in.

## Quick start (development)
```bash
pnpm install
# create web/.env (gitignored) with:
#   DATABASE_URL            pooled Postgres connection string
#   DATABASE_URL_UNPOOLED   direct connection string (for prisma db push)
#   AI_GATEWAY_API_KEY      optional; without it a deterministic generator is used
#   AI_GATEWAY_MODEL        optional; default google/gemini-2.5-flash-lite
pnpm --filter web exec prisma generate
pnpm db:push && pnpm db:seed   # creates tables + the reviewer account
pnpm dev                       # web app on http://localhost:3001
pnpm build:ext                 # extension -> extension/dist (talks to http://localhost:3001)
```
Load `extension/dist` unpacked as above. Never commit `web/.env`. After extension changes run `pnpm build:ext` and reload the extension.

Sharing finds an existing account by email (the person must have signed up first). Seeded test account: `reviewer@showonce.dev` / `showonce-review-2025` (override with `TEST_EMAIL` / `TEST_PASSWORD` when seeding). Without `AI_GATEWAY_API_KEY` everything still works; generation just uses fixed rules.

## Using it
1. **Record**: sign in to the site yourself, open the tab, press Record, do the task once, press *Stop and generate*. Passwords, card fields and secrets are skipped; only committed field values are kept.
2. **Review**: after Stop the panel first lists exactly what will be sent for generation and lets you turn AI off. Then it shows what was recorded as plain steps, inputs and checks. Edit anything (rename, reorder, add or delete steps and checks, mark a step risky, change what varies), then press **Test it** to run the steps once in the current tab. Nothing is saved until you press **Save to library**.
3. **Library**: skills live on the server. The web app has the same guided editor, version history (every edit is a new version), sharing by email, and per-run step logs. **Check** re-runs a skill with its example values; a skill whose last run failed is marked *Needs attention*.
4. **Run**: pick a skill, fill the inputs (or describe the request in a sentence; anything unresolved is asked, never guessed) and press Run. Each step shows in the timeline and on the page. A failed check, an ambiguous or missing element, or a sign-in page pauses the run with the reason; risky clicks need your explicit confirmation; **Stop** works at any point. ShowOnce never types passwords on websites: sign in yourself, then retry.

## Proof of trusted clicks
Build and load the extension, serve `extension/dist` (`pnpm dlx serve extension/dist -l 5000`) and open `/fixtures/click-test.html`, then run the dev button in the panel. The page prints `isTrusted=true`; its own "Script click" button prints `isTrusted=false`, which is what `element.click()` gives you.

## Scripts
| | |
|---|---|
| `pnpm test` | skill package self-test (format, generator, sanitizer, lint, edit rules); no DB |
| `pnpm typecheck` | all workspaces |
| `pnpm test:web` | delete, share, versions/runs rules (dev DB, cleans up after itself) |
| `pnpm test:e2e` | real Chrome + built extension, end to end (needs `pnpm dev`, network, a display) |
| `pnpm test:mutations` | resolver resilience against a changing local page |
| `pnpm test:safety` | runner safety: gates, approval binding, Retry vs repeat, one run at a time, Stop during startup |
| `pnpm test:all` | all of the above |
| `pnpm build:ext` / `pnpm zip:ext` | build the extension / package it (`API_URL=<server> pnpm zip:ext` for production) |
| `pnpm db:push` / `pnpm db:seed` | sync the schema / seed accounts |

The e2e test needs `npx agent-browser@0.45.0 install` once.

See [architecture.md](architecture.md) for how it works, [decisions.md](decisions.md) and [difficulties.md](difficulties.md) for the choices and problems, [docs/DEPLOY.md](docs/DEPLOY.md) for deploying and releasing, and [AGENTS.md](AGENTS.md) before changing code.
