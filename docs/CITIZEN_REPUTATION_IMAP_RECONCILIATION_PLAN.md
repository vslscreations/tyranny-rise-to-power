# Citizen Reputation + 3D iMap branch reconciliation

Status: **historical; superseded by [`UNIFIED_TEST_DELIVERY_REPORT.md`](UNIFIED_TEST_DELIVERY_REPORT.md)**. The approved final iMap and apartment changes have been reconciled in `integration/closed-beta-test`; use that report for current branch and migration status.

## Current branch state

- Common base: `a0736c3`.
- Citizen Reputation: `feature/citizen-reputation-phase-1` at `50a4411`.
- 3D iMap: `imap/3d-integration` at `ac2d2cf`.
- These are separate worktrees. Do not reset, rebase, cherry-pick, or merge while iMap performance work is ongoing.

## Change ownership

Citizen Reputation adds the public classification badge and RPC fetch, owner-only rule/history controls, profile styling, the reputation migration, and reputation/profile tests and documentation.

3D iMap adds the Three.js renderer and build, city assets/layout, loader integration, performance/lifecycle changes, iMap tests, and the Club Tyranny catalog migration. The iMap branch also adds one sign-out cleanup call in `app.js` to release renderer resources.

`app.js` is the only shared changed path. A `git merge-tree` preview combines both sides without textual conflict markers, but the resulting file still needs a manual review to retain:

- `loadSocialProfileView()` reputation classification lookup and profile badge.
- Owner reputation rules/history UI and its authorization handling.
- `TyrannyIMap.release('logout')` alongside existing iMap close and auth cleanup.

No iMap renderer, art, camera, or geometry changes are part of the Citizen Reputation branch.

## Recommended sequence after performance sign-off

1. Confirm Claude's final performance checkpoint and that `imap/3d-integration` has no unfinished shared-file edits. Record its exact HEAD and working-tree state.
2. Merge `feature/citizen-reputation-phase-1` into `imap/3d-integration` with a merge commit, preserving both histories. Resolve `app.js` only if the final performance edits create a new overlap.
3. Review the final shared `app.js` and run `git diff --check`.
4. Run the combined regression suite (`npm test`), renderer bundle check (`npm run check:renderer3d`), renderer browser tests (`npm run test:renderer3d`), and bundle build (`npm run build:renderer3d`). Then conduct authenticated visual acceptance from a local build that serves the merged branch.
5. Recheck TEST migration history before any database operation. Reputation migrations are already applied; never replay them. `20261202000060_imap_nightclub_display_name.sql` is safe and compatible with the applied catalog foundation `20261202000005`, but it is still pending on TEST and was reviewed only in this task. Apply it only under a separately authorized TEST rollout and then verify the stable `nightclub` key and `Club Tyranny` display value.
6. Save a combined integration checkpoint after the tests and authorized TEST catalog verification pass. Keep Production and GitHub Pages untouched.

## Current acceptance hold

Live role-simulated reputation authorization checks passed and two owner verification audit records were retained. Signed-in desktop/mobile profile presentation remains pending because no usable dedicated TEST credentials were available and the existing signed-in browser served a different code branch. Complete this UI check after a merged TEST local build can use an authorized TEST session. Do not manufacture persistent social content until the test account session is available; normal post creation awards XP.
