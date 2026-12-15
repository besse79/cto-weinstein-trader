-- Nullable for legacy six-decimal marks. Never infer prices for historical rows.
ALTER TABLE mkd_paper_position_marks
 ADD COLUMN IF NOT EXISTS source_close NUMERIC
 CHECK (source_close > 0 AND close = round(source_close, 6)
   AND market_value_eur = round(quantity * source_close, 6));
