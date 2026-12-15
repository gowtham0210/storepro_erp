-- More than one invoice number series (Phase E, M13-07).
--
-- The standard series stays in document_sequences ('sale_invoice'), as it always has. A shop can add other
-- series, such as EXP for exports or B2B for business buyers, and pick one on each bill. A series can start
-- again at 1 every financial year (1 April): its numbers then carry the year, for example EXP26-27-000001, so
-- two years never give the same number. Series are never deleted, only switched off, so every past number
-- still belongs to a series that can be named.
CREATE TABLE invoice_series (
  series_id     INTEGER PRIMARY KEY,
  prefix        TEXT NOT NULL UNIQUE CHECK (length(prefix) BETWEEN 1 AND 8),
  next_number   INTEGER NOT NULL DEFAULT 1 CHECK (next_number >= 1),
  min_digits    INTEGER NOT NULL DEFAULT 6 CHECK (min_digits BETWEEN 1 AND 12),
  resets_yearly INTEGER NOT NULL DEFAULT 0 CHECK (resets_yearly IN (0, 1)),
  -- The financial year the counter is in ("26-27"); empty until the first number is made.
  last_fy       TEXT,
  active        INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
) STRICT;
