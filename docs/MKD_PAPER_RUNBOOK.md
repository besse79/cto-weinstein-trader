# Weinstein MKD PAPER orchestration

Policy reference on the Trading Factory host: `/home/benoit/trading-factory-closure/evidence/paper-data-policy-2026-12-08.md`.

The scheduler path is disabled by default. It requires both `WEINSTEIN_MKD_PAPER_ENABLED=true` and `WEINSTEIN_PAPER_ONLY_MODE=true`; `BROKER_ENABLED` and `LIVE_EXECUTION_AUTHORIZED` must stay false. No broker client or broker endpoint is imported by the cycle.

Before a cycle can write a PAPER ledger event, the read-only MKD snapshot must provide a current unique identity and validity interval, factual provider/revision/publication/first-availability/observation timestamps, complete OHLCV sessions for the exact MIC calendar, and data timestamps no later than the scan cutoff. Session dates and open/close timestamps come from `GET /v1/calendars/sessions`; absent, mismatched, stale, future, incomplete, or ambiguous data blocks the cycle. `staged_unverified` remains staged and is labelled non-certified throughout the cycle, marks, transaction evidence, and UI.

Fills are allowed only at the first post-signal session open when that session is the current cycle business day. A missed open is recorded as `MISSED_FIRST_POST_SIGNAL_SESSION_NO_BACKFILL`; the scheduler never fills at a historical open on a later day. Position management uses only subsequent completed bars and the existing four-position, long-only, EUR, 1% risk and 25% allocation guards.

The cycle is serialized by a PostgreSQL advisory transaction lock and unique business-day run key. The daily order ledger, stop updates, provenance events, and valuation marks commit atomically. Replaying a successful business day is a no-op. Migration `006_mkd_paper_cycles.sql` adds the audit tables without rewriting prior orders or candles; deployment must take the normal verified backup before applying it. Rollback restores the backed-up application release and database through the existing verified restore procedure.

The isolated end-to-end PostgreSQL test uses frozen data and asserts buy, mark, stop sale, idempotence, staged-data rejection when provenance is incomplete, no backfill after a missed open, zero broker calls, and cash within the 500 EUR fixture budget. Production deployment and environment activation remain separate release steps.
