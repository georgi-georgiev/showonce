# Deploy and release

## Web app (Vercel + Postgres)
1. **Database**: a Postgres (the Neon integration on Vercel works). You need a pooled and a direct connection string.
2. **Vercel project**: import the GitHub repo. Settings → *Root Directory* `web`, enable *Include source files outside of the Root Directory* (needed for `packages/skill`). Framework: Next.js. With the CLI, deploy from the **repo root**: `vercel --prod --yes`.
3. **Environment variables**: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, and server-side only `AI_GATEWAY_API_KEY` (+ optional `AI_GATEWAY_MODEL`, default `google/gemini-2.5-flash-lite`). Optional budgets: `LIMIT_GENERATE_DAY` (default 40), `LIMIT_FILL_DAY` (default 300) per account. Never put these in the repo or the extension.
4. **Build command**: `prisma generate && prisma db push --skip-generate && next build` (see `web/vercel.json`). Switch to `prisma migrate deploy` once migrations are committed.
5. **Seed accounts** once, from your machine: `pnpm db:seed` with `DATABASE_URL` pointed at the target database (`reviewer@showonce.dev`, or set `TEST_EMAIL` / `TEST_PASSWORD`). `pnpm --filter web db:seed -- --users-only` creates both dev users without re-adding the example skill.

**Sharing** needs no mail setup: the owner types the email of an existing account. Grants that were created for addresses with no account before this change have no recipient and do nothing; the owner can remove them from the share list.

Registration is open and every user can spend AI Gateway credits; keep a budget on the key as well (the per-account daily limits above are a second line).

## Extension release
1. Bump `version` in `extension/manifest.json` and `extension/package.json`.
2. Build the ZIP against production: `API_URL=https://<your-app>.vercel.app pnpm zip:ext` → `extension/showonce-extension.zip`. The script removes the old ZIP and cleans `extension/dist` first, so nothing stale ships. (The server URL is also editable on the panel's sign-in screen.)
3. Publish a GitHub release with the ZIP as an asset (`gh release create vX.Y.Z extension/showonce-extension.zip`). The site's **/install** page downloads `releases/latest`, so it never goes stale.
4. Run `pnpm build:ext` again so `extension/dist` points back at localhost for development.

## Before you hand it over
- **Rotate secrets** that were ever pasted anywhere (database password, AI Gateway key) and update them in Vercel.
- **Clean-profile check**: fresh Chrome profile → unzip the release ZIP → Load unpacked → sign in with a test account → run a seeded skill.
- **Real runs**: run each target skill with two inputs, one never recorded (Open Library, Wiktionary, GitHub issues). Include one run with a failed check and one that you Stop mid-way. Log failures in `difficulties.md`.
- `pnpm test:all` passes.

A reviewer needs only: the live URL, a test account, and the ZIP.
