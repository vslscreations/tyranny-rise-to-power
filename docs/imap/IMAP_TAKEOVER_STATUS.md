# iMap development takeover — final local delivery

## Preserved baseline and checkpoints

Worktree: `tyranny rise to power - phase6-11-integration`; branch `imap/integration-phase6-11`. Starting commit `fe93d82`, no tracked modifications. Useful untracked artwork and the incomplete building client were preserved. Separate artwork checkpoint **539f464** registered all 20 ordinary variants,30 nighttime overlays and 4 NPC candidate sheets before further development. No approved image bytes changed.

## Completed locally

- All 80 delivered files are registered, hash/dimension/format/alpha verified and decoded in the actual game renderer. Both billboard raster concepts remain inactive and untouched. All 20 ordinary variants and their20 overlays now appear in actual renderer slots, rather than relying on registration alone.
- Owner-selected billboardB is implemented: live Presidential screen on the Tower façade, Community screen on Store roof;144:98 internal content, zoom-aware tap bounds and independent host-label taps. Former lots remain plazas. Stable catalog keys, destinations, functional footprints and 40-square walking loop remain unchanged.
- Corrected seven decorative bottom parcels clipping beyond the world, foreground NPC routes/scale, transparent ordinary framing, mobile labels and nighttime square readability. Approved pixels, material/perspective and renderer layer ordering are preserved. Overlays are emissive above a single city tint.
- Completed the previously untracked building client, serialized room transitions, guarded late results, merged live/history messages with removal tombstones and preserved report drafts. Hardened presence snapshot/broadcast ordering and bounded retention.
- Added owner-managed stable-key external HTTPS allowlist and fresh live-ad navigation validation. No websites are seeded. Completed newsroom/owner room-report review with reasoned idempotent soft removal/dismissal and immutable audits.
- Preserved existing social/room/occupancy infrastructure, audited owner game-rule proposals and 90-day citizen inspection, settlement snapshots/quote integrity and wallet/XP rules. Existing home data now refreshes the open iMap HUD immediately without adding polling.
- Closed/signed-out maps no longer poll clock/billboard services. Count-only presence updates reuse markers. Migration58 bounds fanout, preserves earliest queued time during continued movement, atomically drains latest rows and coalesces counts. Corrected unreleased presence cron schedules to supported second intervals.
- Fixed TEST website preparation so it requires a validated TEST config and cannot accidentally package Production configuration under a TEST label. Deferred concepts/private tooling/backend files are excluded.

## Verification

Final full regression: **408/408 passed**, no failures/cancellations/skips;23 JavaScript syntax checks and a clean diff check. Detailed results are recorded in `IMAP_TEST_RESULTS.md`. Focused final artwork/geometry/NPC checks35/35; browser actual-renderer checks pass with no uncaught exceptions. Full details and performance limits are in `IMAP_VISUAL_QA_TAKEOVER.md`.

The local1,000-entry database batch test and 1,000-member browser fixture verify bounded processing, not real authenticated capacity. Warm mobile-size idle frame samples were approximately 16.7ms median/p95 with 60 visible markers; real devices and real1,000-session fanout remain unverified.

## TEST rollout status and remaining release gates

Read-only TEST migration history ends at20261201000016. All 17 reviewed Phase6–11 migrations are unapplied there, including new57 external destinations,58 presence hardening and 59 moderation. Older local/remote histories differ; no bulk push/blanket repair is safe. Exact checksums and an offline17-file package are prepared. Existing8 relevant Edge Functions are ACTIVE by metadata; no Edge source changed or deployment occurred, and source/CORS parity remains an acceptance check.

Remaining: reviewed TEST rollout, live RLS/private sockets/cron and protected fingerprints/Advisors; authenticated A/B/moderator acceptance including wallet/XP/retries; physical iPhone/Android checks; explicit Social activation decision if wanted; budget/quota and real load verification for 1,000 sessions. The website and database package are prepared, not published/applied.

No Production access, remote write, migration apply, deployment, Git push, new economic rule, extra feature or unrelated art production occurred. See `IMAP_CLOSED_BETA_RELEASE_CHECKLIST.md` and `IMAP_REMAINING_OWNER_DECISIONS.md` for the exact remaining gates.

## Files changed in the completion checkpoint

Approved artwork additions are listed by exact path/hash in `approved-artwork.json` and preserved in the separate artwork checkpoint. Completion files:

- `.gitignore`
- `admin/imap-admin-billboards.js`
- `admin/imap-admin-buildings.js`
- `admin/imap-admin.js`
- `docs/imap/IMAP_ASSET_MANIFEST.md`
- `docs/imap/IMAP_ASSET_PRODUCTION_MANIFEST.md`
- `docs/imap/IMAP_CLOSED_BETA_RELEASE_CHECKLIST.md`
- `docs/imap/IMAP_DECISION_LOG.md`
- `docs/imap/IMAP_DEVELOPMENT_CHECKLIST.md`
- `docs/imap/IMAP_HANDOFF.md`
- `docs/imap/IMAP_MASTER_SPEC.md`
- `docs/imap/IMAP_REMAINING_OWNER_DECISIONS.md`
- `docs/imap/IMAP_TAKEOVER_STATUS.md`
- `docs/imap/IMAP_TEST_RESULTS.md`
- `docs/imap/IMAP_TEST_ROLLOUT_MANIFEST.json`
- `docs/imap/IMAP_VISUAL_QA_TAKEOVER.md`
- `imap/assets/README.md`
- `imap/imap-assets.js`
- `imap/imap-billboards.js`
- `imap/imap-buildings.js`
- `imap/imap-presence.js`
- `imap/imap-world-clock.js`
- `imap/imap.css`
- `imap/imap.js`
- `package.json`
- `supabase/migrations/20261202000050_imap_presence.sql`
- `supabase/migrations/20261202000057_imap_external_destinations.sql`
- `supabase/migrations/20261202000058_imap_presence_batch_hardening.sql`
- `supabase/migrations/20261202000059_imap_chat_moderation.sql`
- `tests/imap-ambient-npcs.test.cjs`
- `tests/imap-assets.test.cjs`
- `tests/imap-billboards-client.test.cjs`
- `tests/imap-buildings-client.test.cjs`
- `tests/imap-chat-moderation.test.cjs`
- `tests/imap-external-destinations.test.cjs`
- `tests/imap-geometry.test.cjs`
- `tests/imap-presence-budget.test.cjs`
- `tests/imap-presence-client.test.cjs`
- `tests/imap-world-clock-client.test.cjs`
- `tests/pages-artifact.test.cjs`
- `tools/build-pages-artifact.mjs`
- `tools/prepare-imap-test-rollout.mjs`
- `tools/release-preflight.mjs`

## TEST rollout continuation

Remote rollout began only after reconfirming `lbudrtbplhztjsazbito` is the healthy TEST project. Six migrations applied and recorded: `20261202000000`, `00005`, `00006`, `00030`, `00050`, `00058`. Migration40 correctly failed closed because TEST has no owner registry/helper (`20261130000018`/`19` are absent); it was not recorded and subsequent dependent migrations were not attempted. Presence schema/RLS/function grants/Realtime policy and10/30-second cron job rows were verified. No Edge Functions required deployment from this code checkpoint. Integration TEST browser is open at sign-in.

The other11 migrations, owner authorization prerequisite, authenticated gameplay/mobile acceptance and real load capacity remain pending. Full evidence and resume steps: `IMAP_TEST_DEPLOYMENT_ACCEPTANCE_REPORT.md`. No TEST users or wallets were changed. Production and public Pages are untouched.
