# Phase 11: GitHub Pages Deployment Security and Release Preflight (Implementation Record)

Author: Claude, 2026-11-27. Branch `imap/phase11-pages-security`, based on `1b9a30c` (Copilot's latest checkpoint commit). **Local only**: nothing pushed or deployed, no GitHub settings changed, and the Pages source is unchanged.

## Recovered sandbox work
Source: `~/Downloads/coding projects/tyranny rise to power - pages sandbox` (HEAD `47df311`). It was read only and left untouched.

| Sandbox file | Outcome |
|---|---|
| `.github/workflows/pages-deploy.yml` | **Kept and strengthened.** <ul><li>Permissions: read-only at top level; `pages`/`id-token` only on the deploy job.</li><li>No `npm ci`, because the builder uses only Node built-ins.</li><li>`persist-credentials: false`.</li><li>Removed the `paths` filter: it silently skipped new runtime folders such as `admin/`.</li><li>Deployments no longer cancel each other.</li><li>Preflight runs twice: inside the build and on the upload directory.</li><li>Production environment is enforced.</li></ul> |
| `tools/build-pages-artifact.mjs` | **Kept the allowlist approach; rewritten around a shared allowlist.** <ul><li>Adds `admin/`, plus exclusion of unused design material in `assets/`.</li><li>Deterministic copying, unsafe-path, symlink and special-file rejection, and an output-inside-repo guard.</li><li>Writes `version.json` without a timestamp.</li><li>Runs the new preflight.</li><li>The sandbox's `--validate` behaved the same as build; both scripts are kept for compatibility.</li></ul> |
| `docs/github-pages-security.md` | **Updated.** Adds the public-repository limitation, the manual source-switch procedure, rollback, and what the preflight does and doesn't cover. |
| `package.json` | **Updated.** The sandbox's `pages:validate`/`pages:build` scripts are kept; adds `pages:preflight` and `pages:build:test`. |
| `.gitignore` | **Updated.** Adds `.pages-build/` and `.pages-build-test/` to the baseline file. |

## New files
- **`tools/release-preflight.mjs`:** the reusable release preflight. It checks:
  - required files and forbidden files;
  - broken local references in HTML, CSS, JS, the manifest and the service worker, plus missing scripts and styles;
  - root-absolute paths that break under the repository subpath;
  - TEST configuration in a production artifact;
  - secrets, with JWT roles decoded and values never printed;
  - admin module wiring;
  - service-worker cache safety.
- **`tools/pages-smoke.mjs`:** a headless Chrome smoke test that serves the artifact under `/tyranny-rise-to-power/`. It uses Node built-ins and the DevTools protocol, with no npm packages.
- **`tests/pages-artifact.test.cjs`:** 6 tests on a self-contained temporary fixture.
- **This record.**

## Artifact contents
- **Included:**
  - Root: `index.html`, `manifest.webmanifest`, `service-worker.js`, `scipt.css`, `supabase-config.js` (public URL and anon key), `supabase-client.js`, `app.js`, `activity-center.js`, `creator-notifications.js`, `notifications.js`, `live-balance.js`, `leveling.js`, `onboarding.js`, `tutorials.js`, `push-notifications.js`.
  - Directories: `assets/`, `images/` (images only), `imap/` (`.js`, `.css`, images), `admin/` (`.js`, `.css`).
  - Generated: `version.json`.
- **Excluded:**
  - Folders: `supabase/`, `docs/`, `tests/`, `test-bootstrap/`, `tools/`, `node_modules/`, `Claude outputs/`, `.git*`, `.env*`.
  - Files: `package*.json`, Markdown, SQL, archives, `.txt`/`.csv`/`.url`, `.DS_Store`, root preview PNGs, `new.html`, `readme.md`, `LEVELING.md`, `PUSH-NOTIFICATIONS.md`.
  - Unused design material: `assets/references/` and `assets/skill tree asset pack.0/` (not referenced by any runtime file).

## Test results
- **`tests/pages-artifact.test.cjs`: 6/6.** Covers:
  - allowlist contents and exclusions;
  - reproducibility (identical tree hash across builds);
  - 4 missing-dependency cases;
  - 10 forbidden-file cases;
  - unsafe paths and symlinks (file, directory, output escape);
  - 10 configuration, secret and path cases. Secret values are never printed, and a TEST artifact is allowed only with `--env test`.
  - admin modules included and loaded, with no SQL;
  - workflow least privilege and main-only.
- **Realistic layout:** the real runtime code from the Mac working tree, with stub images under the **real asset names** (582 asset files, plus `images/`) and a fake public config.
  - Baseline layout: **573 files, preflight passed, 0 warnings.**
  - Combined Phase 6 + 9 + 10 + catalog + analytics layout: **580 files, passed.** It includes `admin/imap-admin.js`, `admin/imap-admin-billboards.js`, `admin/imap-admin-analytics.js`, `admin/imap-admin.css`, `imap/imap-world-clock.js`, `imap/imap-billboards.js` and `imap/imap-catalog.js`.
  - Reproducible. No excluded material is present: 0 hits for references, skill pack, README, License, `.DS_Store`, `.sql`, `.md`, previews, `.env`.
- **Browser smoke test** (headless Chrome 153 at `http://127.0.0.1/tyranny-rise-to-power/`):
  - Combined layout: page loads under the subpath; 24 same-origin scripts and 4 stylesheets; **0 same-origin failures**; `TyrannyIMap`, `TyrannyIMapCatalog` (12 buildings), `TyrannyIMapAdmin` and `TyrannyBillboards` initialised. No admin UI is visible without an owner session.
  - Baseline layout: 18 scripts and 3 stylesheets, **0 same-origin failures**.
  - The only console error is the Supabase CDN, which is blocked by this sandbox's network. **Not verified:** sign-in, live Supabase calls, the production deployment, and the real image bytes.

## Remaining release blockers
1. The owner must switch Pages to GitHub Actions (manual; see `docs/github-pages-security.md`) and protect the `github-pages` environment to `main`.
2. If the repository is public, `docs/` and `supabase/` remain readable on github.com. Decide whether to make the repository private, or accept that exposure. Rotate any secret that was ever committed.
3. Integrate and merge the five feature packages (after Phase 5) and run `npm test`. Run the database privilege audit and RLS suites; this preflight doesn't cover them.
4. Run a smoke test against the real repository checkout with real images, using `CHROME=… node tools/pages-smoke.mjs` on the Mac, then a live check after the first Actions deployment.
5. Optional: pin the actions to commit SHAs.

## Integration sequence
1. Run `Claude outputs/phase11-pages-security/APPLY_PHASE11_PAGES_WORKTREE.sh`. It creates `imap/phase11-pages-security` from `1b9a30c`, verifies the baseline, checks disk space and conflicts, dry-runs and applies the patch, then runs the tests and a local build.
2. Merge it together with the other packages. It touches only `package.json`, `.gitignore` and new files, so it doesn't conflict with Phase 6, 9 or 10, the catalog or analytics.
3. On the merged branch, run `npm run pages:build`, then `CHROME=/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome node tools/pages-smoke.mjs`.
4. Switch the Pages source (owner, manual) and dispatch the workflow on `main`.
