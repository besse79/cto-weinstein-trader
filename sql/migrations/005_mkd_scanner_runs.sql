-- Durable daily MKD scanner output. Results are research-only and can never authorize PAPER.
CREATE TABLE IF NOT EXISTS mkd_scanner_runs (
 id BIGSERIAL PRIMARY KEY,
 business_day DATE NOT NULL UNIQUE,
 started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 finished_at TIMESTAMPTZ,
 status TEXT NOT NULL CHECK(status IN ('RUNNING','SUCCESS','PARTIAL','FAILED')),
 expected_count INTEGER NOT NULL DEFAULT 0 CHECK(expected_count>=0),
 scanned_count INTEGER NOT NULL DEFAULT 0 CHECK(scanned_count>=0),
 eligible_count INTEGER NOT NULL DEFAULT 0 CHECK(eligible_count=0),
 attempt_count INTEGER NOT NULL DEFAULT 1 CHECK(attempt_count>0),
 source TEXT NOT NULL CHECK(source='MKD_VERSIONED_READ_ONLY'),
 mode TEXT NOT NULL CHECK(mode='RESEARCH_ONLY'),
 error TEXT,
 details JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE IF NOT EXISTS mkd_scanner_results (
 run_id BIGINT NOT NULL REFERENCES mkd_scanner_runs(id) ON DELETE CASCADE,
 symbol TEXT NOT NULL,
 currency TEXT NOT NULL CHECK(currency IN ('EUR','USD')),
 instrument_id TEXT,
 mic TEXT,
 source TEXT,
 provider TEXT,
 quality_status TEXT,
 session_day DATE,
 exclusion_reason TEXT NOT NULL,
 reasons JSONB NOT NULL,
 payload JSONB NOT NULL,
 eligible BOOLEAN NOT NULL DEFAULT false CHECK(eligible=false),
 paper_eligible BOOLEAN NOT NULL DEFAULT false CHECK(paper_eligible=false),
 execution_authorized BOOLEAN NOT NULL DEFAULT false CHECK(execution_authorized=false),
 PRIMARY KEY(run_id,symbol)
);
CREATE INDEX IF NOT EXISTS idx_mkd_scanner_runs_day ON mkd_scanner_runs(business_day DESC);
CREATE INDEX IF NOT EXISTS idx_mkd_scanner_results_reason ON mkd_scanner_results(run_id,exclusion_reason);
