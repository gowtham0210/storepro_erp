-- M16-13: an exchange links the return taken and the bill made for the
-- replacement goods (docs/returns.md §14). Each of the two documents is an
-- ordinary return and an ordinary sale; this row only records that they were
-- made together, in one step, so either can be found from the other.
--
-- Like the documents it points to, an exchange can't be changed or deleted.

CREATE TABLE exchanges (
  exchange_id    INTEGER PRIMARY KEY,
  sale_return_id INTEGER NOT NULL UNIQUE REFERENCES sale_returns (sale_return_id),
  sale_id        INTEGER NOT NULL UNIQUE REFERENCES sales (sale_id),
  created_at     INTEGER NOT NULL
) STRICT;

CREATE TRIGGER exchanges_immutable_update BEFORE UPDATE ON exchanges
BEGIN SELECT RAISE(ABORT, 'exchanges are immutable'); END;
CREATE TRIGGER exchanges_immutable_delete BEFORE DELETE ON exchanges
BEGIN SELECT RAISE(ABORT, 'exchanges are immutable'); END;
