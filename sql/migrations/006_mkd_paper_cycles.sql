-- Scheduler-owned MKD PAPER audit trail. It never authorizes or records broker orders.
CREATE TABLE IF NOT EXISTS mkd_paper_cycle_runs (
 business_day DATE PRIMARY KEY,
 status TEXT NOT NULL CHECK(status IN ('RUNNING','SUCCESS','BLOCKED','FAILED')),
 started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 finished_at TIMESTAMPTZ,
 order_count INTEGER NOT NULL DEFAULT 0 CHECK(order_count>=0),
 details JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS mkd_paper_valuation_runs (
 business_day DATE PRIMARY KEY,
 cash_eur NUMERIC(18,6) NOT NULL CHECK(cash_eur>=0),
 market_value_eur NUMERIC(18,6) NOT NULL CHECK(market_value_eur>=0),
 equity_eur NUMERIC(18,6) NOT NULL CHECK(equity_eur>=0),
 source TEXT NOT NULL CHECK(source='MKD'),
 data_mode TEXT NOT NULL CHECK(data_mode IN ('MKD_CERTIFIED','MKD_STAGED_PAPER')),
 quality_status TEXT NOT NULL CHECK(quality_status IN ('valid','staged_unverified')),
 certified BOOLEAN NOT NULL,
 providers TEXT[] NOT NULL DEFAULT '{}',
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mkd_paper_position_marks (
 business_day DATE NOT NULL REFERENCES mkd_paper_valuation_runs(business_day) ON DELETE CASCADE,
 instrument_id BIGINT NOT NULL REFERENCES instruments(id),
 symbol TEXT NOT NULL,
 quantity NUMERIC(18,6) NOT NULL CHECK(quantity>0),
 close NUMERIC(18,6) NOT NULL CHECK(close>0),
 market_value_eur NUMERIC(18,6) NOT NULL CHECK(market_value_eur>=0),
 session_day DATE NOT NULL,
 quality_status TEXT NOT NULL CHECK(quality_status IN ('valid','staged_unverified')),
 provider TEXT,
 revision INTEGER CHECK(revision IS NULL OR revision>0),
 published_at TIMESTAMPTZ,
 first_available_at TIMESTAMPTZ NOT NULL,
 observed_at TIMESTAMPTZ,
 PRIMARY KEY(business_day,instrument_id)
);

CREATE TABLE IF NOT EXISTS mkd_paper_trade_events (
 order_id BIGINT PRIMARY KEY REFERENCES orders(id),
 instrument_id BIGINT NOT NULL REFERENCES instruments(id),
 side TEXT NOT NULL CHECK(side IN ('BUY','SELL')),
 signal_day DATE,
 fill_day DATE NOT NULL,
 mkd_instrument_id TEXT NOT NULL,
 mic TEXT NOT NULL,
 source TEXT NOT NULL CHECK(source='MKD'),
 quality_status TEXT NOT NULL CHECK(quality_status IN ('valid','staged_unverified')),
 data_mode TEXT NOT NULL CHECK(data_mode IN ('MKD_CERTIFIED','MKD_STAGED_PAPER')),
 certified BOOLEAN NOT NULL,
 provider TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(revision>0),
 published_at TIMESTAMPTZ NOT NULL,
 first_available_at TIMESTAMPTZ NOT NULL,
 observed_at TIMESTAMPTZ NOT NULL,
 warning TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
