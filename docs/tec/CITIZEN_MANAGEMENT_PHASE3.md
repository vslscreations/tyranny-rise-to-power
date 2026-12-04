# Citizen Management Phase 3: Security Intelligence

Phase 3 adds deterministic, review-only security signals to the isolated Citizen Management workstation. Scans do not change citizen balances, account status, or access. Scheduled execution is opt-in and the migration does not create a Production job.

## Detection coverage

- Financial integrity: reconciliation differences, wallet mutations without independently matching source records, source-attributed events without settlement references, duplicate settlement references, and casino/stock amount and balance inconsistencies.
- Gameplay integrity: iMap encounter and lap rewards compared with current authoritative reward configuration, payments without retained matching activity, duplicate encounter payments, and MoneyTree rewards without an approved submission.
- Transfers: repeated sender/recipient pairs, high citizen gift frequency, recent-account funnels, and concentration of receipts from one sender. Transfer findings are statistical review signals.
- Gambling and trading: casino settlement math is checked against the source ledger and wallet event. Large payouts relative to wagers are informational pending reliable outcome/odds data. Stock trade arithmetic, fees, wallet deltas, and post-trade balances are checked; realized profit is not inferred without cost-basis history.
- Account security: repeated account-status changes are surfaced only from existing administrative activity records. Authentication events, device identifiers, private messages, and other intrusive telemetry are not collected.

Flags retain their rule version, severity, quality, explanation, evidence, related citizens, review status, and first/last detection. Fingerprints suppress duplicate flag records while retaining refresh history. No rule is an automatic punishment decision.

## Coverage and interpretation limits

- Financial reconstruction begins at the recorded opening snapshot. Activity before that point can be incomplete and is labeled accordingly.
- Ordinary scans process at most 500 citizens and each source query is capped at 500 rows per citizen. Financial event processing uses an event ID cursor; other source tables use a rolling 90-day window with a short overlap. Older non-financial source history and records beyond per-source limits require focused follow-up or improved indexing/archival strategy.
- A payout that is unusual relative to a wager is not proof of an invalid game result. Reliable game outcome/odds references are not consistently available for retrospective verification.
- Stock sale proceeds are recorded separately from realized profits. Cost-basis history is insufficient to report verified realized profit.
- Historical records vary by application and migration cutover. Missing source records are reported as unavailable rather than reconstructed from assumptions.
- Investigation access is separately delegated from in-game political roles. Delegates can inspect and draft within explicit scopes; only the owner can resolve or dismiss cases, change rule configuration, manage delegations, or change scheduling.

## Local verification

The database tests apply migrations `20261203000022`, `20261203000023`, and `20261203000024` in PGlite with synthetic citizens. The 1,000-citizen workload exercises a bounded incremental security scan over 1,000 wallet events. External TEST database history was unavailable during this phase; apply and history verification remain a release integration check.
