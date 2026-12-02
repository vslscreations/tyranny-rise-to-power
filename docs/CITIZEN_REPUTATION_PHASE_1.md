# Citizen reputation · Phase 1

Every existing and newly created citizen starts at 50 (Neutral). The score represents public perception. Time, balances, XP, level, careers and private choices have no effect on it. In this release the only automatic action is initializing a citizen’s account. Both gameplay hooks are unattached and both rule values start empty.

## Owner decisions

The following values are proposals for a later release. Choosing a value in **Moderator → Citizen management → Reputation rules** stages it privately. Turning on a producer requires a separately approved database change.

| Existing event | Proposed adjustment | Evidence and eligibility |
| --- | ---: | --- |
| A citizen’s credited Local News article becomes published | +2 once per article | The newsroom records the author, publisher, publication timestamp and public status. Credit the author. Editing or republishing a credited article cannot earn it twice. A newsroom author may also be the publisher; approve that eligibility explicitly before activation. |
| An ordinary MoneyTree question answer receives moderator approval in a public discussion | +1 once per answer | Use the pending-to-approved transition on an attributed, top-level question answer, with a reviewer and timestamp. The discussion must be active, visible through the public feed, unrestricted by profession and outside iMap. The answer may have been visible while pending; the qualifying public fact would be its verified approval. |
| FakeBook posts, comments, likes and shares | 0 | Visibility proves publication but does not establish public service or misconduct. Repetition makes volume a poor measure of reputation. |
| Votes, purchases, investments, casino play, wallet credits and XP | 0 | These actions describe personal decisions or economic activity. |
| iMap walks, MoneyTree encounter settlements, financial and Petty Crime outcomes | 0 | Settlement records establish a game outcome. Neither a loss nor avoidance establishes publicly verified wrongdoing by the participant. |
| Social encounters, building chat, direct messages, complaints and moderation reports | 0 | Participants, recipients or moderators may see an event without a verified finding becoming public. |
| Previously hidden wrongdoing | Defer | A future approved mechanism would have to publish an attributable finding with its own stable event ID. No current producer qualifies for a deduction. |

The publicity checks follow the [MoneyTree feed](../supabase/functions/get-moneytree-feed/index.ts), [MoneyTree moderation transaction](../supabase/migrations/20261130000054_imap_moneytree_atomic_submission.sql), [newsroom publication transaction](../supabase/migrations/20261130000021_local_news_articles_and_newsroom.sql), [iMap settlement](../supabase/migrations/20261201000011_imap_phase5c_final_settlement.sql) and [social encounter implementation](../supabase/migrations/20261202000051_imap_social_encounters.sql).

## Public and administrative access

Signed-in citizens see a shield and classification beside the name on the shared public profile, including profiles opened from MoneyTree. The classification lookup returns a single text value. Missing data leaves the badge absent. A failed optional lookup preserves the rest of the profile.

Only the existing project owner can stage rule values or inspect a citizen’s current score and history. In **Citizen management**, select the citizen, open **Inspect private reputation history** and enter a reason. Results are ordered newest first, 50 per page. Each inspection and rule change records the authenticated operator, reason and timestamp in the private administrative audit table. Rule changes also record the previous and new values.

## Implementation and activation

The [migration](../supabase/migrations/20261203000000_citizen_reputation.sql) requires the existing citizen table, Supabase authentication roles and approved owner authorization function. It backfills citizens and installs the registration trigger in one transaction. Keep the citizen_reputation schema private and outside Realtime publications.

A private ledger stores the source ID, event type, citizen, rule value and actual before/after scores. Each settlement locks the rule and citizen, clamps the score and commits the ledger receipt and score together. A unique event-type/source-ID pair prevents replays even after rule changes. Server and browser API roles have no direct settlement or table privileges. Citizen deletion follows the existing account lifecycle through cascading foreign keys.

For later activation, confirm the proposed event, beneficiary, points, treatment of old records and current feed visibility with the owner. Validate the selected producer in TEST and bind only that producer in a reviewed migration. Setting a rule back to empty disables future settlements. Past ledger entries and scores remain available for auditing. Phase 1 supplies no backfill of historical actions and no changes to eligibility, rewards, elections or the iMap environment.

## Verification

The existing project suite passed all 412 checks. The [reputation database tests](../tests/citizen-reputation-database.test.cjs) and [profile and owner-tool tests](../tests/citizen-reputation-profile.test.cjs) passed all 13 additional checks. The database tests used a disposable PostgreSQL instance and eight independent clients for concurrent settlements. The frontend tests exercised the shared profile loader and renderer with simulated API responses, including late and failed responses. Live signed-in acceptance on Supabase is pending a separate TEST rollout.
