# Unified iMap, Apartment, and Citizen Reputation TEST Delivery

Date: 2026-12-01 (Pacific)

## Branch and source checkpoints

- Integration branch: `integration/closed-beta-test`.
- Final delivery documentation checkpoint: `03abe02`.
- Source apartment checkpoint: `e969716` (`feature/basic-apartment`).
- Frozen iMap source checkpoint: `1d0b8e8` (`imap/3d-integration`). It is an ancestor of this branch; `imap/imap.js`, `imap/imap.css`, and `imap/imap-assets.js` match that checkpoint.
- Citizen Reputation source checkpoint: `a746957` (`fix/test-owner-social-xp`), merged once into the apartment line at merge commit `01f9b4f`.
- Original feature branches/worktrees were preserved.

## TEST database

The only remote project used was TEST `lbudrtbplhztjsazbito`. No Production project or GitHub Pages deployment was accessed.

Relevant migration history verified before and after this delivery:

| Scope | TEST migration versions / action | Result |
| --- | --- | --- |
| Social, public profile, reputation | `20261109`, `20261110000000`, `20261111`–`20261115`, `20261130000023`, `20261130000030`, `20261203000000` | The ten previously accepted versions remain applied; no replay. The exact list and security audit are in `CITIZEN_REPUTATION_TEST_DEPENDENCY_AUDIT.md`. |
| Approved iMap rollout | `20261202000039`–`000042`, `20261202000050`–`000059` | Already applied and verified in `imap/IMAP_TEST_DEPLOYMENT_ACCEPTANCE_REPORT.md`; no replay. |
| Club Tyranny | `20261202000060` | Applied. Internal key remains `nightclub`; public name is Club Tyranny. |
| Basic asset catalog prerequisite | `20261130000031` | Applied after category/column/key and data-preservation checks. Adds visible `basic_home` and `basic_vehicle` rows with NULL prices and purchase disabled. |
| Owner lookup and directory prerequisites | `20261130000032`, `20261130000033` | Approved owner-gated functions restored and recorded; existing citizen rows retained. |
| Basic Apartment display name | `20261202000061` | Applied after `00031`. Updates only the `basic_home` display name/description. The identifier, pricing, eligibility and ownership model remain unchanged. |
| Owner self-check repair | `20261203000001` | Approved authorization helper restored; grants remain authenticated-only. |
| FakeBook XP rule/trigger | `20261203000002` | Approved 1 XP social-post rule and server-side idempotent trigger restored. The MoneyTree approved reward remains 5 XP. |

Before the catalog migration, TEST had six citizens, six private citizen rows, no `basic_home`/`basic_vehicle` catalog rows, and zero total balances and XP in the inspected baseline. The migrations did not modify citizen, authentication, inventory, purchase, wallet, or XP records. Read-back confirmed the apartment and vehicle listings are visible with NULL prices and no purchase enablement. Reputation rules remain NULL and the reputation event ledger remains empty; no gameplay reputation adjustment was activated.

## Verification

- Combined regression suite: **451/451 passed**. This includes the social/profile and reputation database security tests, owner authorization tests, FakeBook reward idempotency tests, iMap integration/adaptive-resolution checks, and the other combined feature regressions.
- Three.js renderer suite: **53/53 passed**, including lifecycle, presence, billboards, performance configuration, fallback and teardown checks.
- Basic Apartment UI harness: **35/35 passed** across desktop/mobile, owned/unowned housing, vehicle parking bay and Store `Price TBD` purchase-disabled paths.
- Renderer build consistency: `npm run check:renderer3d` passed; generated bundle matches its source.
- TEST Pages artifact preflight: passed for a TEST-configured static artifact (670 files). This was a local preflight only; nothing was published.
- Unified TEST browser page: served from the guarded local server, showing the red TEST banner and exact project reference `lbudrtbplhztjsazbito`.

The first regression attempt used an invalid host locale for temporary PostgreSQL checks. The suite was rerun with a valid UTF-8 locale and passed completely. No remaining local test failures are known.

## Authenticated FakeBook settlement still required

The server-side rule and duplicate protection are deployed and covered by tests, but a live, signed-in post has **not** been created. The previously saved dedicated-account credential was unavailable to this session, and the signed-in owner/Jones account must not be used for reward testing. No temporary post or XP was created; nothing was deleted or adjusted to mask activity. The baseline inspected before this delivery was six citizens and zero aggregate XP.

To complete the explicitly authorized live acceptance, sign in at `http://localhost:8787/` as the dedicated `imap-walk-test-a@example.test` account and leave the app ready on FakeBook. Do not send its password in chat. Then create one temporary post, verify exactly one XP ledger award, retry the same logical event only if the UI permits a safe idempotency check, and delete only that temporary post. Preserve the legitimate XP reward and audit records. No reputation adjustment is to be generated.

## Delivery state

The integrated local TEST build is available at **http://localhost:8787/**. It is served by `tools/dev-test-server.cjs`, which rejects a non-TEST config and injects only the TEST project configuration. Use the branch and report above as the unified handoff. Do not deploy this branch to Production or GitHub Pages without separate authorization.

The only remaining user-dependent acceptance step is the authenticated dedicated Walk Test A FakeBook post and cleanup described above. iMap and apartment visual acceptance were already approved by the owner; reputation owner acceptance and migration results were accepted.
