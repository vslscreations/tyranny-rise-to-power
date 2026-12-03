# Owner bulk balance adjustments

The existing owner Balance Adjustment panel supports one citizen or all citizens, with add, deduct,
and set operations. The owner is excluded by default and can be opted in explicitly. Each request
requires a written reason, a server-computed economic impact preview, and a separate confirmation.

The database applies each request in one transaction. It locks the target rows, verifies the preview
is still current, checks the idempotency key against the original payload, writes the administrative
record and linked per-citizen ledger entries, updates balances, and emits private balance-change
signals. The active Live Events leaderboard uses the existing statement-level balance trigger.
Stale previews and idempotency-key payload conflicts return PT409 so the client refreshes the preview
and requires confirmation again.

## Migration and integration

Apply `supabase/migrations/20261203000016_owner_bulk_balance_adjustments.sql` after the existing
release-candidate migrations `20261203000013_imap_tutorial_and_tips.sql`,
`20261203000014_conflict_errcode_pt409.sql`, and
`20261203000015_imap_presence_hide_building_occupants.sql`. The standalone draft was not applied by
the implementation task. Remote TEST migration history could not be queried in this integration
session because no Supabase CLI access token was available; the linked local metadata pointed to
Production and was not used. Verify the TEST migration ledger before applying 00016 there.

The migration expects the owner balance ledger and Live Events schema to be present. In particular,
the existing `imap_event_leaderboard_signal` trigger from migration 00012 is responsible for
throttled active-event leaderboard refreshes after balance updates.

## Verification

`tests/owner-bulk-balance-adjustments.test.cjs` exercises 1,000 synthetic citizens, idempotent
replays, payload conflicts, set-to-current-balance entries, stale-preview PT409 behavior, linked
ledger/audit history, and all-or-nothing rejection on insufficient funds. No Production adjustment,
migration, merge, or publication is part of this feature.
