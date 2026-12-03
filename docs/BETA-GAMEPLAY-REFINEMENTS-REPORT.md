# Final Beta Gameplay Refinements — report

Branch `feature/beta-gameplay-refinements` (from Production `68c8413`). **Not deployed:** Production and GitHub Pages are untouched. TEST received the 3 migrations listed under "TEST" below.

## New migrations (forward-only)
| Version | Purpose |
|---|---|
| `20261203000017_social_only_notifications` | Removes non-social notifications at the source |
| `20261203000018_imap_stock_exchange_landmark` | Connects the `stocks` landmark to the existing `stockmarket` app |
| `20261203000019_diploma_requirement_50` | Lowers the diploma requirement from 200 to 50 |
| `20261203000020_imap_social_gift_and_scam_preview` | Adds the $50 gift and the locked scam preview |

## 1. Notifications
The source survey found 4 functions that emit notifications: `capture_game_notification`, `trade_stock`, `finish_citizen_xp_event` and `imap_resolve_encounter`. The client only reads notifications.

**Removed:**
- Lucky 7 results
- store purchases
- stock buy/sell
- MoneyTree reward credit
- daily clock-in
- level-up cash
- avatar/party "Profile settings updated"
- education, career and class changes (purchases, for example)

Three triggers now had no remaining purpose and were dropped: `notify_casino`, `notify_clock_in` and `notify_rewards`.

**Kept:**
- messages, comments, replies, likes and reposts, follows, followed-user posts and mentions
- iMap greet, and the new gift received
- MoneyTree replies and challenges, and moderation outcomes
- post/comment/chat removal, report status
- admin balance adjustment, purchase reversal, account status/privilege change ("Account status updated")
- the welcome notice, and world polls and news

**Unchanged:** receipts, ledgers, `capture_world_activity` (the audit trail), balance and XP realtime sync, and leaderboard signals.

Existing notification rows are not deleted.

## 2. Building popups
- The Enter button was removed, along with the "Public chat: available inside" line.
- Open App is unchanged.

**Consequence:** the building room and chat markup, the presence controller and the occupancy/chat database objects are still in place, but there is now **no way into building rooms or building chat from iMap**. Occupancy still shows as "Citizens here".

## 3. Layering
From bottom to top inside the iMap overlay:
1. map
2. HUD (5)
3. Tips (6)
4. building/app sheet (20)
5. encounter (40)
6. tutorial (90)

While a sheet or encounter is open, Tips is hidden and non-interactive; during an encounter the bottom HUD is non-interactive too.

Verified on TEST in the browser, desktop and 375×812 mobile.

## 4. Stock Exchange
The client geometry, the 3D layout and the server catalog now use `appId: 'stockmarket'`. The artwork and footprint are unchanged.

Verified on TEST: the popup shows "Open Stock Exchange", the Stock Exchange app opens, and Return to iMap goes back to iMap.

## 5. Diploma (200 → 50, price $1,000)
**Updated:**
- `purchase_store_item`: Production's live definition with only the threshold changed
- `store_catalog.requirements`
- the `store-checkout-quote` Edge Function
- the Store client fallback and error mapping

The tutorial and Tips text contain no number, so they needed no change. Existing approved contributions count toward the new threshold. Nothing is reset or auto-awarded, and existing diplomas are kept.

**TEST, in a rolled-back transaction as Test A:**
- 49 approved → `23514 requires 50`
- 50 → purchased: education set, $1,200 including tax
- everything rolled back; Test A's balance is still $9.00

## 6. Social encounter
- **GIVE A GIFT — $50:** the transfer runs inside `imap_resolve_encounter`.
  - Both wallets are locked in a fixed order. The giver is debited and the recipient credited in the same transaction.
  - Each gift is recorded in `imap_social_gifts`, which allows one row per encounter and is not readable from the browser.
  - Both balances sync over realtime, and the recipient gets a social notification.
  - Insufficient funds or no eligible recipient (missing or self) is refused, and the encounter stays open.
  - In the client, the gift option is disabled with an explanation when there is no target.
- **🔒 SCAM A CITIZEN — $100:** the client shows it as visible but disabled, with the Criminal Handbook explanation. The server refuses it (`choice_locked`): no settlement, no deduction, no award.
- **Content:** one approved definition, `social.street.crossing-paths`, with the options Say hello, Gift and Scam. Probabilities, walk limits and reputation are unchanged.
- **Category activation:**
  - **Production: `social` is enabled (700 bp) but has no content**, so it currently produces nothing. Deploying 00020 adds content, which means **social encounters would start appearing in Production**.
  - TEST: `social` is disabled.
  - No activation flag was changed in either environment. Decide on this before deploying.

**TEST, rolled back, Test A → another citizen:**
- scam → `choice_locked`
- $9 → `insufficient_funds`
- +$100 → `resolved`: A 109→59, B 0→50, total 109→109
- same request → `replayed`
- new request → `already_resolved`
- 1 gift row

## Tests
**New:**
- `tests/social-only-notifications.test.cjs` (2)
- `tests/imap-social-gift-database.test.cjs` (1): scam locked, self/no recipient, insufficient funds, exact $50, total money unchanged, replay and duplicate, RLS

**Updated for the open Stock Exchange:**
- `imap-geometry`
- `imap-catalog-client`
- `imap-catalog-database`
- `imap-assets`

**Results:** renderer check 53/53, Pages build and production preflight passed, full suite 510/510 (one expected-list update in `imap-return-nav` for the new Stock Exchange destination, rerun green).

## TEST changes and drift
**Applied to TEST:** 00019 (threshold change made in place on TEST's own function) and 00020.

**Not applied to TEST:**
- 00018: TEST lacks the `stockmarket` catalog app (migration `20261203000003` was never applied there).
- 00017: TEST has no `capture_game_notification`, no notify triggers and no stock market tables.

Both are covered by the PGlite tests.

## Deployment notes (when approved)
- `supabase db push` applies 00017–00020.
- **Also redeploy the `store-checkout-quote` Edge Function.** Otherwise the Store quote will still show /200, although the server enforces 50.
- Decide whether social encounters should go live before applying 00020 (see section 6).

## Owner decision (2026-12-03)
Social encounters **go live** with this release. Production's `social` category stays enabled (700 bp, unchanged), and applying 00020 adds the `social.street.crossing-paths` content, so citizens will start meeting other active citizens with Say hello, Give a Gift ($50) and the locked Scam option. No activation change is needed. Deployment itself still awaits review approval.
