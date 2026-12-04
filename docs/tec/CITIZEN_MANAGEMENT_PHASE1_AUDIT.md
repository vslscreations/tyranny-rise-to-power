# TEC Citizen Management Phase 1: Financial and Activity Audit

**Repository baseline:** `1beff10214f48457dc4c302775c6aa386c96ce15` (`origin/main`, the supplied deployment checkpoint). The initial checkout was a separate dirty development branch and was left untouched. This audit is based on committed migrations and application code at the baseline; it is not a query of the live Production or TEST databases.

**Reconciliation coverage:** the new migration `20261203000022_tec_citizen_management_financial_activity.sql` captures existing wallet balances as zero-delta, verified opening snapshots while holding an exclusive lock on `citizen_private`. Every subsequent insert and balance update is captured by database triggers in the same transaction. The change journal is the single normalized cash ledger; existing settlement receipts supply attribution metadata, so they are not added a second time to income and expenditure totals. Historical completeness before the cutover is explicitly not claimed.

## Existing cash mutation pathways

| Pathway | Authoritative writer and record | Duplicate/concurrency and balance evidence | Reconciliation finding |
|---|---|---|---|
| MoneyTree approval rewards | Moderation/atomic contribution settlement; `moneytree_reward_ledger` records citizen, contribution key, category, amount and timestamp. | Unique contribution key; balance credit and ledger are in settlement transaction. Legacy reward issuance predates complete ledger coverage. | New capture links the wallet delta to the reward row. Pre-cutover payouts cannot be reconstructed completely. |
| MoneyTree daily clock-in | `moneytree_clock_in_claims` plus its server-side claim RPC. | One claim per citizen/window and serialized wallet settlement. Claim includes reward/window; previous/resulting balance are not on the receipt. | New capture adds both balances and links the clock-in claim. No separate employment payroll source was found. |
| iMap walking, encounter, lap and financial outcomes | `imap_reward_ledger`; records encounter/lap, cash credit, debit, XP and outcome. `imap_investments` records stake, balance at quote, result and gross return. | Unique encounter/lap reward keys; encounter and wallet locks, with settlement in the same database transaction. `balance_before` exists on the reward ledger after Phase 5C, but receipt coverage depends on the event type. | New capture provides before/after on each wallet delta and links matching iMap receipts. Outcome content older than its ledger coverage is not backfilled. |
| Lucky 7 wagers and payouts | `process_lucky7_game` and its corrected Roulette/Blackjack implementations; `lucky7_transaction_history`. | Unique `(citizen_id,idempotency_key)`, wallet row lock, wager, payout, net change and `balance_after`. | Exact net cash movement and gross wager/payout are both exposed in transaction details. Wager and payout are not separate wallet updates in the current settlement. |
| Stock purchases and sales | `trade_stock`; `stock_market_trades` and `stock_market_positions`. | Request UUID unique by citizen; locks wallet, company and position; records gross, fee, cash flow and balance after. | Buy cash outflow and sell proceeds are normalized separately from ordinary income. Realized profit per sale is not stored; average cost can change over time, so historical realized P&L cannot be independently asserted from trade rows alone. |
| Store purchases and sales tax | `purchase_store_item`; immutable receipt in `store_purchases`. | Request key unique by citizen; wallet lock and atomic inventory, receipt and balance write. Receipt records subtotal, tax, final charge and resulting balance, but not previous balance. | New capture records previous/resulting balances and attributes the full deduction; receipt detail separates the tax component. No external treasury account or tax remittance ledger was found. |
| Citizen gifts | `imap_resolve_encounter`; `imap_social_gifts`. | Unique encounter gift, encounter/request replay protection, both wallet rows locked in stable citizen order, giver and recipient resulting balances recorded. | New capture records one negative and one positive row, links both to the same gift and related citizen, and reconciliation nets the transfer to zero. |
| Individual owner adjustment | `owner_adjust_citizen_balance`; `owner_balance_adjustments`. | Unique owner idempotency key; transaction records reason, signed amount, before/after; protected server flag and owner check. | New capture links cash change to its administrative adjustment reference. Zero-delta set actions remain administrative audit entries, not cash transactions. |
| Nationwide owner adjustment | `owner_bulk_balance_apply`; `owner_bulk_balance_adjustments`, item links, and per-citizen `owner_balance_adjustments`. | Unique operation key, advisory lock, stable wallet locks, recalculated preview and one atomic transaction; each changed wallet has before/after. | New capture reuses the per-citizen adjustment receipt and does not double-count the bulk header. |
| Level rewards | XP award/level settlement; `citizen_xp_ledger` and `citizen_level_rewards`. | Unique XP event and `(citizen_id,level)` reward; wallet is locked before XP and reward rows. Reward receipt records amount/event/level but not balances. | New capture links each wallet delta to the level reward and records before/after. |
| Store refunds/reversals | `store_purchases` has a guarded completed-to-reversed transition and reversal metadata; `store_reversal_admins` stores authorization. | Repository migration explicitly leaves reversal processing RPC to a later implementation. No refund wallet mutation function was found in the baseline. | No refund is fabricated. If a separate operational/manual refund exists outside repository migrations, it was not verifiable here; future changes are captured as unclassified unless they use a known receipt path. |
| Initial balances / other writes | `citizen_private.balance` is authoritative. The registration RPC creates citizen/private rows; the repository contains several revisions of the balance protection trigger. | Existing initial value is not a historical transaction ledger. Database guard rejects direct browser changes and allows scoped server settlement flags. | One verified cutover snapshot per existing wallet; new wallet creation receives a zero-delta opening event. Any later server write without a matching receipt is visible as `unclassified_cash_change`, enabling discrepancy detection. |

No independent cash pathway for a separately implemented employment payroll, cash taxes, generic fee, or refund settlement was found in the committed migration inventory. Stock fees and Store taxes are included in their receipts. This is a repository finding, not a verified statement about untracked database functions or live-only configuration.

## Implemented investigation foundation

The migration provides owner-authorized, `SECURITY DEFINER` RPCs with no direct browser table access:

- `tec_search_citizens`: bounded name-prefix/UUID search and pagination.
- `tec_citizen_summary`: public identity, account summary, XP/reputation where present, and cash reconciliation.
- `tec_financial_transactions`: normalized, signed cash events with timestamps, source/category, transfer party, settlement/admin reference, balance before/after, source details and attribution status; date range capped at 90 days and pages capped at 100.
- `tec_financial_breakdown`: credits, deductions, net and category subtotals for the same bounded period. Each wallet delta is included once. Purchases include tax separately as receipt metadata; gambling retains wager, payout and net; stock sales distinguish proceeds from realized profit, which is unavailable in current records.
- `tec_reconcile_balance`: compares the authoritative wallet with the cutover balance plus captured deltas and reports unexplained differences.
- `tec_inspect_financial_transaction`: single normalized event inspection.
- `tec_related_transfers`: paginated gift transfer counterparties.
- `tec_activity_timeline`: significant existing world-activity events plus iMap encounter, reputation and financial events. Private-message, private-conversation, public-chat message-body records, wallet profile rows, and push-subscription/device events are excluded.

Sensitive RPC calls create `tec_investigation_access_audit` entries containing the requester, operation, target, bounded filter summary and timestamp. The log is not exposed to ordinary citizens or service-role browser clients. Calls are currently limited to the existing owner authorization through `moneytree_owners`; no TEC staff role, office UI, AI access, or SQL/service-role interface is created.

## Activity and privacy coverage

The existing `world_activity` journal records many citizen/profile, MoneyTree contribution and moderation, Store, casino, stock, owner administration, level/XP and notification actions from its own start date. Its current trigger list does not include all newer iMap encounter/reputation sources; this phase adds those through a read-only normalized timeline union rather than changing settlement behavior. Existing public activity history starts at its own `world_activity_settings.recording_started_at`; earlier actions are unavailable. Citizen reputation events exist only where a rule actually produced a row. XP initialization is intentionally silent and only later changes are recorded.

The repository exposes no approved Supabase Auth audit-log source in these migrations. Authentication and security event history is therefore not included or claimed. The timeline does not read private message bodies or authentication tokens.

## Gaps and next phase

- Baseline and all live database migration history remain unverified because remote TEST credentials were unavailable; no remote database was accessed.
- The verified opening balance starts the exact balance reconciliation coverage. It does not prove that the wallet was historically correct before cutover.
- Historical cash flows before existing source-ledger coverage cannot be reconstructed in full. No synthetic backfill is performed.
- Store refund/reversal settlement is not implemented in this source baseline.
- Stock sale proceeds and fees are recorded, but realized profit is not persisted per sale.
- Unknown server-side cash changes remain visible and can produce a reconciliation discrepancy; they are not assigned a guessed source.
- Phase 2 should resolve refund settlement coverage, realized stock profit accounting, and an explicitly governed TEC staff authorization model before any staff or AI interface is added.
