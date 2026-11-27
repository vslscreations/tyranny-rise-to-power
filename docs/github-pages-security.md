# GitHub Pages deployment security

The game is a static site on GitHub Pages: `https://vslscreations.github.io/tyranny-rise-to-power/`. It talks to Supabase, which does all authorization through RLS and RPC grants. This document covers **what the website serves**, how that is checked, and how to switch over and roll back.

## The most important limitation
**Restricting the deployed artifact does not make files private.**
- If the repository is public, everything committed to it is publicly readable on github.com, now and in its history: migrations, documentation, tests and tools.
- The allowlist only stops those files from being *served as part of the website*. That reduces casual exposure (for example, published docs that describe odds and economics), but it is not secrecy.
- Anything that must stay private (encounter answers, credentials, private content) must never be committed to this repository. Private encounter content lives in the separate private content repository for this reason.
- Secrets that were ever committed must be **rotated**. Removing them from the artifact or from later commits is not enough.

Also:
- The Supabase **anon key** is public by design and must ship in `supabase-config.js`, or the game can't run. Security comes from RLS and RPC grants, not from hiding that key.
- The **service-role key** must never reach the frontend or the repository.

## What is published (positive allowlist)
`tools/release-preflight.mjs` (`ALLOWLIST`) is the single definition, and `tools/build-pages-artifact.mjs` copies only:
- **Root runtime files:**
  - `index.html`, `manifest.webmanifest`, `service-worker.js`, `scipt.css`
  - `supabase-config.js`: public URL and anon key only
  - `supabase-client.js`, `app.js`, `activity-center.js`, `creator-notifications.js`, `notifications.js`, `live-balance.js`, `leveling.js`, `onboarding.js`, `tutorials.js`, `push-notifications.js`
- **Directories, by extension:**
  - `assets/` (images): excluding the unused design material in `assets/references/` and `assets/skill tree asset pack.0/`
  - `images/` (images, PWA icons)
  - `imap/` (`.js`, `.css`, images): iMap, world clock, billboards, catalog
  - `admin/` (`.js`, `.css`): the owner Control Center (billboards, analytics, audit)
- **Generated:** `version.json` (`{build, env}`), with no timestamp, so the artifact is reproducible.

**Never published:** `supabase/` (migrations, SQL, CLI state), `docs/`, `tests/`, `test-bootstrap/`, `tools/`, `node_modules/`, `Claude outputs/`, `.env*`, `.git*`, `package*.json`, Markdown, SQL, archives, logs, keys, `.txt`/`.csv`/`.url` licence and metadata files, `.DS_Store`, preview images at the repository root, and any file not on the allowlist.

**Administrative modules** are ordinary public JavaScript. They contain no data and no privileges. Every admin action is an RPC that the database checks for ownership. Publishing them reveals the shape of the admin UI, not admin data.

## Checks (local and in CI)
`node tools/build-pages-artifact.mjs --env production` (alias `npm run pages:build`) copies the allowlist deterministically, then runs the preflight. Any error stops the build **before** upload. `npm run pages:preflight` re-checks an existing artifact.

The preflight checks:
1. Required runtime files are present.
2. The artifact contains no forbidden, hidden or non-allowlisted files, no symlinks and no unsafe names.
3. Every `<script>`, stylesheet, manifest icon, CSS `url()` and quoted asset path in JS resolves inside the artifact. Missing scripts and styles are errors; unresolved JS asset strings are warnings.
4. There are no root-absolute paths (`/assets/...`): they break under the `/tyranny-rise-to-power/` repository subpath.
5. A production artifact must use the production Supabase project, must contain no TEST project reference, and must include the anon key.
6. Secrets: private keys, `sb_secret_…`, `service_role`, GitHub, AWS, Stripe and Slack tokens, and database URLs with passwords. Every JWT is decoded: only `role: anon`, only in `supabase-config.js`. **Values are never printed**, only file, line and type.
7. Admin modules loaded by `index.html` must exist, and must contain no SQL.
8. Service worker: the current push-only worker has no cache and so no stale-update risk. Any future fetch handler must use a versioned cache name and must not cache Supabase API responses.

**What the preflight does not cover:** database authorization, RLS and RPC grants. Those are covered by the database test suites and the privilege audit (Phase 11 §6.2). A clean preflight says nothing about server security.

## Workflow (`.github/workflows/pages-deploy.yml`)
- **Triggers:** push to `main` and manual dispatch. Both jobs require `github.ref == refs/heads/main`, so feature branches and pull requests never deploy.
- **Permissions:**
  - Top level: `contents: read`.
  - Only the deploy job: `pages: write` and `id-token: write`.
  - Checkout runs with `persist-credentials: false`.
- **No dependencies installed:** the builder uses Node built-ins only. No repository secrets are used.
- **Order:** build and preflight run first, then the preflight is repeated on the upload directory, then upload, then deploy. Deploys don't cancel each other.
- **Optional hardening (recommended):**
  - Pin the actions to commit SHAs.
  - Protect the `github-pages` environment so it only accepts `main`.

## Switching GitHub Pages to the workflow (manual, by the owner)
1. Merge the integration branch to `main` only after the release checklist passes. The workflow does nothing until step 3.
2. Locally run `npm run pages:build`, serve `.pages-build` under `/tyranny-rise-to-power/`, and smoke-test it.
3. GitHub → repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. **Settings → Environments → github-pages → Deployment branches:** `main` only.
5. **Actions → GitHub Pages deployment → Run workflow** on `main`. Check the deployed site: it loads, sign-in works, iMap opens, and `version.json` shows the commit.
6. Confirm that internal paths now return 404 on the site, for example `/tyranny-rise-to-power/docs/`, `/supabase/` and `/package.json`.

## Rollback
- **Bad deployment:** Actions → GitHub Pages deployment → **Re-run** the last good run, or dispatch it on a previous good commit after reverting on `main`.
- **Workflow problem:** Settings → Pages → Source back to **Deploy from a branch** (`main` / root). This restores the previous publishing method immediately. That method publishes the whole branch again, including `docs/` and `supabase/`, so treat it as temporary.
- **Leaked secret:** rotate the secret in Supabase or GitHub first. Then fix the repository. A redeploy alone does not help.
