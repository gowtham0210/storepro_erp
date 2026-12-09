-- M25-18: the device history for Release 1.2.2 (warranty claims, devices back to the
-- supplier). The decisions are in docs/electronics.md (§2.2, §4, §6.2, §10) and
-- docs/planning/RELEASE_1_2_2_TASKS.md (D1 to D9).
--
-- No service uses any of this yet: claims come in M25-19 and M25-20, supplier
-- returns of devices in M15-20. A store that never tracks a serial number keeps
-- every table here empty.
--
--  * serial_events is REBUILT. SQLite cannot change a CHECK, and the list of event
--    types is a CHECK. Every row is copied with its id, so links and the order of
--    events stay as they were. Its four views and the triggers that read it
--    (serial_units_rules, serial_events_rules) are dropped first and made again;
--    v_serial_current, v_serial_stock_parity and serial_units_rules are made
--    again word for word as in 0022.
--  * Two new links on serial_events: supplier_credit_note_item_id (the purchase
--    return line a device went back on) and warranty_claim_id.
--  * Seven new event types, two new statuses (WITH_SUPPLIER, REPLACED):
--
--      RETURNED_TO_SUPPLIER             IN_STOCK      -> WITH_SUPPLIER   stock -1
--      FAULTY_TO_SUPPLIER               FAULTY        -> WITH_SUPPLIER   stock  0
--      SUPPLIER_RETURN_REVERSED         WITH_SUPPLIER -> IN_STOCK        stock +1
--      FAULTY_SUPPLIER_RETURN_REVERSED  WITH_SUPPLIER -> FAULTY          stock  0
--      WARRANTY_REPLACED_OUT            SOLD          -> REPLACED        stock  0
--      WARRANTY_REPLACEMENT_IN          (new device)  -> SOLD            stock  0
--
--    A reversal has two types, one for each way out, so the status and the stock
--    effect of every event can be read from its type alone (docs/electronics.md §4).
--  * A device may go back to the supplier only on the bill line it came in on
--    (its RECEIVED event). A device with no RECEIVED event (opening stock, a stock
--    adjustment) cannot (D6).
--  * The stock side of a FAULTY device on a purchase return (D5) is NOT here: the
--    purchase return still takes its whole quantity out of stock through
--    v_inventory_movements (0020). M15-20 changes that before any service writes a
--    FAULTY_TO_SUPPLIER event; until then v_serial_stock_parity would show it.
--  * warranty_claims and warranty_claim_events: a claim on a sold device and the
--    steps it goes through. The claim's status is worked out from its latest step
--    (v_warranty_claim_status), never stored. Both tables are append-only.
--  * A replacement device comes from the service centre (D1): it is a new device
--    whose first event is WARRANTY_REPLACEMENT_IN. It carries the sale line of the
--    claim, so it is held under the customer's original sale. Its warranty end
--    date is written on the claim's REPLACED step (D4) and shown by
--    v_serial_warranty as warranty_ends_on.
--  * While a device has an open claim it cannot be returned or its sale voided.
--  * document_sequences is rebuilt to allow claim numbers (WCL000001).
--  * warranty.manage is added for administrators and managers (D3).
--
-- Runs with foreign keys off (rebuilt tables); they are checked again before commit.

-- ===========================================================================
-- 1. Drop what reads serial_events
-- ===========================================================================

DROP VIEW v_serial_stock_parity;
DROP VIEW v_serial_warranty;
DROP VIEW v_serial_status;
DROP VIEW v_serial_current;
DROP TRIGGER serial_units_rules;
DROP TRIGGER serial_events_rules;
DROP TRIGGER serial_events_immutable_update;
DROP TRIGGER serial_events_immutable_delete;

-- ===========================================================================
-- 2. Warranty claims
-- ===========================================================================

-- Opening a claim is the row itself. Every later step is a warranty_claim_events row.
CREATE TABLE warranty_claims (
  warranty_claim_id   INTEGER PRIMARY KEY,
  claim_number        TEXT NOT NULL UNIQUE,
  serial_unit_id      INTEGER NOT NULL REFERENCES serial_units (serial_unit_id),
  -- The sale line the device is held under: its SOLD line, or for a replacement
  -- the line of the claim it replaced. The warranty belongs to this line.
  sale_item_id        INTEGER NOT NULL REFERENCES sale_items (sale_item_id),
  problem             TEXT NOT NULL CHECK (length(trim(problem)) BETWEEN 1 AND 500),
  -- Worked out by the service when the claim is opened (the end date is a date
  -- calculation done in code, docs/electronics.md §2.2). A claim out of warranty
  -- needs a reason (D2).
  out_of_warranty     INTEGER NOT NULL CHECK (out_of_warranty IN (0, 1)),
  reason              TEXT CHECK (reason IS NULL OR length(trim(reason)) > 0),
  opened_at           INTEGER NOT NULL,
  opened_by_user_id   INTEGER NOT NULL REFERENCES users (user_id),
  approved_by_user_id INTEGER REFERENCES users (user_id),
  request_key         TEXT UNIQUE,
  CHECK (out_of_warranty = 0 OR reason IS NOT NULL)
) STRICT;

CREATE INDEX warranty_claims_serial_unit_id ON warranty_claims (serial_unit_id, warranty_claim_id);
CREATE INDEX warranty_claims_sale_item_id ON warranty_claims (sale_item_id);
CREATE INDEX warranty_claims_opened_at ON warranty_claims (opened_at);
CREATE INDEX warranty_claims_opened_by_user_id ON warranty_claims (opened_by_user_id);
CREATE INDEX warranty_claims_approved_by_user_id ON warranty_claims (approved_by_user_id)
  WHERE approved_by_user_id IS NOT NULL;

--   OPEN (no step yet) -> SENT, REJECTED or CANCELLED
--   SENT               -> REPAIRED, REPLACED or REJECTED
--   REPAIRED, REPLACED, REJECTED -> HANDED_BACK
--   HANDED_BACK, CANCELLED: the end
CREATE TABLE warranty_claim_events (
  warranty_claim_event_id    INTEGER PRIMARY KEY,
  warranty_claim_id          INTEGER NOT NULL REFERENCES warranty_claims (warranty_claim_id),
  event_type                 TEXT NOT NULL CHECK (event_type IN (
                               'SENT', 'REPAIRED', 'REPLACED', 'REJECTED', 'HANDED_BACK',
                               'CANCELLED')),
  occurred_at                INTEGER NOT NULL,
  by_user_id                 INTEGER NOT NULL REFERENCES users (user_id),
  approved_by_user_id        INTEGER REFERENCES users (user_id),
  -- SENT only: where the device went.
  service_centre             TEXT CHECK (service_centre IS NULL OR length(trim(service_centre)) > 0),
  -- REPLACED only: the new device, and the last day of its warranty (D4).
  replacement_serial_unit_id INTEGER REFERENCES serial_units (serial_unit_id),
  warranty_ends_on           TEXT CHECK (warranty_ends_on IS NULL OR
                                         (length(warranty_ends_on) = 10 AND
                                          date(warranty_ends_on) = warranty_ends_on)),
  note                       TEXT CHECK (note IS NULL OR length(trim(note)) > 0),
  CHECK ((event_type = 'SENT') = (service_centre IS NOT NULL)),
  CHECK ((event_type = 'REPLACED') = (replacement_serial_unit_id IS NOT NULL)),
  CHECK ((event_type = 'REPLACED') = (warranty_ends_on IS NOT NULL)),
  -- Rejecting or cancelling says why.
  CHECK (event_type NOT IN ('REJECTED', 'CANCELLED') OR note IS NOT NULL)
) STRICT;

CREATE INDEX warranty_claim_events_warranty_claim_id
  ON warranty_claim_events (warranty_claim_id, warranty_claim_event_id);
CREATE INDEX warranty_claim_events_by_user_id ON warranty_claim_events (by_user_id);
CREATE INDEX warranty_claim_events_approved_by_user_id ON warranty_claim_events (approved_by_user_id)
  WHERE approved_by_user_id IS NOT NULL;
CREATE UNIQUE INDEX warranty_claim_events_replacement_serial_unit_id
  ON warranty_claim_events (replacement_serial_unit_id)
  WHERE replacement_serial_unit_id IS NOT NULL;

-- ===========================================================================
-- 3. serial_events, rebuilt
-- ===========================================================================

CREATE TABLE serial_events_new (
  -- The order of the ids is the order of the events.
  serial_event_id              INTEGER PRIMARY KEY,
  serial_unit_id               INTEGER NOT NULL REFERENCES serial_units (serial_unit_id),
  event_type                   TEXT NOT NULL CHECK (event_type IN (
                                 'RECEIVED', 'ADJUSTED_IN', 'SOLD', 'SALE_VOIDED',
                                 'RETURNED_RESTOCK', 'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF',
                                 'ADJUSTED_OUT', 'FAULTY_WRITTEN_OFF', 'SERIAL_CORRECTED',
                                 'RETURNED_TO_SUPPLIER', 'FAULTY_TO_SUPPLIER',
                                 'SUPPLIER_RETURN_REVERSED', 'FAULTY_SUPPLIER_RETURN_REVERSED',
                                 'WARRANTY_REPLACED_OUT', 'WARRANTY_REPLACEMENT_IN')),
  occurred_at                  INTEGER NOT NULL,
  by_user_id                   INTEGER NOT NULL REFERENCES users (user_id),
  approved_by_user_id          INTEGER REFERENCES users (user_id),
  goods_receipt_item_id        INTEGER REFERENCES goods_receipt_items (goods_receipt_item_id),
  stock_adjustment_item_id     INTEGER REFERENCES stock_adjustment_items (stock_adjustment_item_id),
  sale_item_id                 INTEGER REFERENCES sale_items (sale_item_id),
  sale_return_item_id          INTEGER REFERENCES sale_return_items (sale_return_item_id),
  supplier_credit_note_item_id INTEGER REFERENCES supplier_credit_note_items (supplier_credit_note_item_id),
  warranty_claim_id            INTEGER REFERENCES warranty_claims (warranty_claim_id),
  return_condition             TEXT CHECK (return_condition IN ('sealed', 'opened', 'faulty')),
  -- SERIAL_CORRECTED only. Both are given together; a NULL secondary removes it.
  new_serial_primary           TEXT CHECK (new_serial_primary IS NULL OR
                                           length(new_serial_primary) BETWEEN 3 AND 64),
  new_serial_secondary         TEXT CHECK (new_serial_secondary IS NULL OR
                                           (length(new_serial_secondary) = 15 AND
                                            new_serial_secondary NOT GLOB '*[^0-9]*')),
  reason                       TEXT CHECK (reason IS NULL OR length(trim(reason)) > 0),

  -- Each event type names exactly the documents it needs, and no other. Several
  -- optional links in one table is a deliberate exception to data-model.md
  -- principle 5: this CHECK says which ones each type needs, so it is never an
  -- open "one of these". A replacement names its claim and the sale line it is
  -- held under.
  CHECK (
    (event_type = 'RECEIVED'
       AND goods_receipt_item_id IS NOT NULL AND stock_adjustment_item_id IS NULL
       AND sale_item_id IS NULL AND sale_return_item_id IS NULL
       AND supplier_credit_note_item_id IS NULL AND warranty_claim_id IS NULL)
    OR (event_type IN ('ADJUSTED_IN', 'ADJUSTED_OUT')
       AND stock_adjustment_item_id IS NOT NULL AND goods_receipt_item_id IS NULL
       AND sale_item_id IS NULL AND sale_return_item_id IS NULL
       AND supplier_credit_note_item_id IS NULL AND warranty_claim_id IS NULL)
    OR (event_type IN ('SOLD', 'SALE_VOIDED')
       AND sale_item_id IS NOT NULL AND goods_receipt_item_id IS NULL
       AND stock_adjustment_item_id IS NULL AND sale_return_item_id IS NULL
       AND supplier_credit_note_item_id IS NULL AND warranty_claim_id IS NULL)
    OR (event_type IN ('RETURNED_RESTOCK', 'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF')
       AND sale_return_item_id IS NOT NULL AND goods_receipt_item_id IS NULL
       AND stock_adjustment_item_id IS NULL AND sale_item_id IS NULL
       AND supplier_credit_note_item_id IS NULL AND warranty_claim_id IS NULL)
    OR (event_type IN ('FAULTY_WRITTEN_OFF', 'SERIAL_CORRECTED')
       AND goods_receipt_item_id IS NULL AND stock_adjustment_item_id IS NULL
       AND sale_item_id IS NULL AND sale_return_item_id IS NULL
       AND supplier_credit_note_item_id IS NULL AND warranty_claim_id IS NULL)
    OR (event_type IN ('RETURNED_TO_SUPPLIER', 'FAULTY_TO_SUPPLIER',
                       'SUPPLIER_RETURN_REVERSED', 'FAULTY_SUPPLIER_RETURN_REVERSED')
       AND supplier_credit_note_item_id IS NOT NULL AND goods_receipt_item_id IS NULL
       AND stock_adjustment_item_id IS NULL AND sale_item_id IS NULL
       AND sale_return_item_id IS NULL AND warranty_claim_id IS NULL)
    OR (event_type = 'WARRANTY_REPLACED_OUT'
       AND warranty_claim_id IS NOT NULL AND goods_receipt_item_id IS NULL
       AND stock_adjustment_item_id IS NULL AND sale_item_id IS NULL
       AND sale_return_item_id IS NULL AND supplier_credit_note_item_id IS NULL)
    OR (event_type = 'WARRANTY_REPLACEMENT_IN'
       AND warranty_claim_id IS NOT NULL AND sale_item_id IS NOT NULL
       AND goods_receipt_item_id IS NULL AND stock_adjustment_item_id IS NULL
       AND sale_return_item_id IS NULL AND supplier_credit_note_item_id IS NULL)
  ),
  -- A device that comes back has a condition. A faulty one is never put back in stock.
  CHECK (
    (event_type = 'RETURNED_RESTOCK'
     AND return_condition IS NOT NULL AND return_condition IN ('sealed', 'opened'))
    OR (event_type IN ('RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF') AND return_condition IS NOT NULL)
    OR (event_type NOT IN ('RETURNED_RESTOCK', 'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF')
        AND return_condition IS NULL)
  ),
  -- A correction gives the new values and a reason. Nothing else has new values.
  CHECK (
    (event_type = 'SERIAL_CORRECTED' AND new_serial_primary IS NOT NULL AND reason IS NOT NULL)
    OR (event_type <> 'SERIAL_CORRECTED'
        AND new_serial_primary IS NULL AND new_serial_secondary IS NULL)
  ),
  -- Setting aside a faulty device for good needs a reason.
  CHECK (event_type <> 'FAULTY_WRITTEN_OFF' OR reason IS NOT NULL)
) STRICT;

INSERT INTO serial_events_new (
  serial_event_id, serial_unit_id, event_type, occurred_at, by_user_id, approved_by_user_id,
  goods_receipt_item_id, stock_adjustment_item_id, sale_item_id, sale_return_item_id,
  return_condition, new_serial_primary, new_serial_secondary, reason)
SELECT
  serial_event_id, serial_unit_id, event_type, occurred_at, by_user_id, approved_by_user_id,
  goods_receipt_item_id, stock_adjustment_item_id, sale_item_id, sale_return_item_id,
  return_condition, new_serial_primary, new_serial_secondary, reason
FROM serial_events
ORDER BY serial_event_id;

DROP TABLE serial_events;
ALTER TABLE serial_events_new RENAME TO serial_events;

CREATE INDEX serial_events_serial_unit_id ON serial_events (serial_unit_id, serial_event_id);
CREATE INDEX serial_events_by_user_id ON serial_events (by_user_id);
CREATE INDEX serial_events_approved_by_user_id ON serial_events (approved_by_user_id)
  WHERE approved_by_user_id IS NOT NULL;
CREATE INDEX serial_events_goods_receipt_item_id ON serial_events (goods_receipt_item_id)
  WHERE goods_receipt_item_id IS NOT NULL;
CREATE INDEX serial_events_stock_adjustment_item_id ON serial_events (stock_adjustment_item_id)
  WHERE stock_adjustment_item_id IS NOT NULL;
CREATE INDEX serial_events_sale_item_id ON serial_events (sale_item_id)
  WHERE sale_item_id IS NOT NULL;
CREATE INDEX serial_events_sale_return_item_id ON serial_events (sale_return_item_id)
  WHERE sale_return_item_id IS NOT NULL;
CREATE INDEX serial_events_supplier_credit_note_item_id ON serial_events (supplier_credit_note_item_id)
  WHERE supplier_credit_note_item_id IS NOT NULL;
CREATE INDEX serial_events_warranty_claim_id ON serial_events (warranty_claim_id)
  WHERE warranty_claim_id IS NOT NULL;
CREATE INDEX serial_events_new_serial_primary ON serial_events (new_serial_primary)
  WHERE new_serial_primary IS NOT NULL;
CREATE INDEX serial_events_new_serial_secondary ON serial_events (new_serial_secondary)
  WHERE new_serial_secondary IS NOT NULL;

-- ===========================================================================
-- 4. Views: the only definitions of these facts
-- ===========================================================================

-- What a device is called now: the latest correction, else the values first entered.
-- Written as two branches so a lookup by serial can use the indexes on the values.
CREATE VIEW v_serial_current AS
SELECT u.serial_unit_id, u.variant_id, u.serial_primary, u.serial_secondary
FROM serial_units u
WHERE NOT EXISTS (SELECT 1 FROM serial_events c
                  WHERE c.serial_unit_id = u.serial_unit_id AND c.event_type = 'SERIAL_CORRECTED')
UNION ALL
SELECT c.serial_unit_id, u.variant_id, c.new_serial_primary, c.new_serial_secondary
FROM serial_events c
JOIN serial_units u ON u.serial_unit_id = c.serial_unit_id
WHERE c.event_type = 'SERIAL_CORRECTED'
  AND c.serial_event_id = (SELECT max(m.serial_event_id) FROM serial_events m
                           WHERE m.serial_unit_id = c.serial_unit_id
                             AND m.event_type = 'SERIAL_CORRECTED');

-- One status per device, from its latest event that is not a correction:
-- IN_STOCK, SOLD, FAULTY, WRITTEN_OFF, WITH_SUPPLIER or REPLACED.
CREATE VIEW v_serial_status AS
SELECT e.serial_unit_id,
       CASE e.event_type
         WHEN 'SOLD' THEN 'SOLD'
         WHEN 'WARRANTY_REPLACEMENT_IN' THEN 'SOLD'
         WHEN 'RETURNED_FAULTY' THEN 'FAULTY'
         WHEN 'FAULTY_SUPPLIER_RETURN_REVERSED' THEN 'FAULTY'
         WHEN 'RETURNED_WRITTEN_OFF' THEN 'WRITTEN_OFF'
         WHEN 'ADJUSTED_OUT' THEN 'WRITTEN_OFF'
         WHEN 'FAULTY_WRITTEN_OFF' THEN 'WRITTEN_OFF'
         WHEN 'RETURNED_TO_SUPPLIER' THEN 'WITH_SUPPLIER'
         WHEN 'FAULTY_TO_SUPPLIER' THEN 'WITH_SUPPLIER'
         WHEN 'WARRANTY_REPLACED_OUT' THEN 'REPLACED'
         ELSE 'IN_STOCK'  -- RECEIVED, ADJUSTED_IN, SALE_VOIDED, RETURNED_RESTOCK,
                          -- SUPPLIER_RETURN_REVERSED
       END AS status,
       e.serial_event_id AS status_event_id,
       e.occurred_at AS status_at
FROM serial_events e
WHERE e.event_type <> 'SERIAL_CORRECTED'
  AND e.serial_event_id = (SELECT max(m.serial_event_id) FROM serial_events m
                           WHERE m.serial_unit_id = e.serial_unit_id
                             AND m.event_type <> 'SERIAL_CORRECTED');

-- Sales that give an active warranty. A SOLD event, or a replacement from a claim,
-- that was later followed by a void, by a return or by its own replacement is not
-- listed. The end date is worked out in code from sold_at and warranty_months,
-- except for a replacement, whose end date was written on the claim
-- (warranty_ends_on; NULL for a device sold over the counter).
CREATE VIEW v_serial_warranty AS
SELECT e.serial_unit_id, e.sale_item_id, si.sale_id, s.invoice_number,
       s.completed_at AS sold_at, w.warranty_months,
       (SELECT ce.warranty_ends_on FROM warranty_claim_events ce
        WHERE ce.warranty_claim_id = e.warranty_claim_id AND ce.event_type = 'REPLACED')
         AS warranty_ends_on
FROM serial_events e
JOIN sale_items si ON si.sale_item_id = e.sale_item_id
JOIN sales s ON s.sale_id = si.sale_id
JOIN sale_item_warranties w ON w.sale_item_id = e.sale_item_id
WHERE e.event_type IN ('SOLD', 'WARRANTY_REPLACEMENT_IN')
  AND NOT EXISTS (SELECT 1 FROM serial_events later
                  WHERE later.serial_unit_id = e.serial_unit_id
                    AND later.serial_event_id > e.serial_event_id
                    AND later.event_type IN ('SALE_VOIDED', 'RETURNED_RESTOCK',
                                             'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF',
                                             'WARRANTY_REPLACED_OUT'));

-- Must always be empty: every tracked variant whose stock differs from the number of
-- its devices on the shelf (1 device = 1000 milli-units).
CREATE VIEW v_serial_stock_parity AS
SELECT t.variant_id, t.on_hand_milli, 1000 * coalesce(n.in_stock, 0) AS serial_milli
FROM v_stock_on_hand t
JOIN product_variants v ON v.variant_id = t.variant_id
JOIN serial_settings ss ON ss.product_id = v.product_id AND ss.tracks_serials = 1
LEFT JOIN (SELECT u.variant_id, count(*) AS in_stock
           FROM serial_units u JOIN v_serial_status st ON st.serial_unit_id = u.serial_unit_id
           WHERE st.status = 'IN_STOCK'
           GROUP BY u.variant_id) n ON n.variant_id = t.variant_id
WHERE t.on_hand_milli <> 1000 * coalesce(n.in_stock, 0);

-- A claim's status: its latest step, or OPEN when it has none.
CREATE VIEW v_warranty_claim_status AS
SELECT c.warranty_claim_id, c.serial_unit_id,
       coalesce(e.event_type, 'OPEN') AS status,
       coalesce(e.occurred_at, c.opened_at) AS status_at
FROM warranty_claims c
LEFT JOIN warranty_claim_events e
  ON e.warranty_claim_event_id = (SELECT max(m.warranty_claim_event_id)
                                  FROM warranty_claim_events m
                                  WHERE m.warranty_claim_id = c.warranty_claim_id);

-- ===========================================================================
-- 5. Append-only
-- ===========================================================================

CREATE TRIGGER serial_events_immutable_update BEFORE UPDATE ON serial_events
BEGIN SELECT RAISE(ABORT, 'serial_events are immutable; add a new entry that points at the old one'); END;
CREATE TRIGGER serial_events_immutable_delete BEFORE DELETE ON serial_events
BEGIN SELECT RAISE(ABORT, 'serial_events are immutable'); END;

CREATE TRIGGER warranty_claims_immutable_update BEFORE UPDATE ON warranty_claims
BEGIN SELECT RAISE(ABORT, 'warranty_claims are immutable; add a step to the claim'); END;
CREATE TRIGGER warranty_claims_immutable_delete BEFORE DELETE ON warranty_claims
BEGIN SELECT RAISE(ABORT, 'warranty_claims are immutable'); END;

CREATE TRIGGER warranty_claim_events_immutable_update BEFORE UPDATE ON warranty_claim_events
BEGIN SELECT RAISE(ABORT, 'warranty_claim_events are immutable'); END;
CREATE TRIGGER warranty_claim_events_immutable_delete BEFORE DELETE ON warranty_claim_events
BEGIN SELECT RAISE(ABORT, 'warranty_claim_events are immutable'); END;

-- ===========================================================================
-- 6. A new device (as in 0022)
-- ===========================================================================

-- Runs after the insert, so the new device is already in v_serial_current: every check
-- looks at the other devices. Cleaning (trim, upper-case, spaces) is done in code; here
-- we hold the rules that must never be broken.
--   * A 15-digit value is an IMEI. It is unique across the whole store, in both slots.
--   * Any other value is unique within its product (all of its variants).
--   * A second identifier needs an IMEI first, and differs from it.
--   * PENDING-SERIAL-<id> is made only by StorePro, for the device with that id.
CREATE TRIGGER serial_units_rules AFTER INSERT ON serial_units
BEGIN
  SELECT RAISE(ABORT, 'this product does not track serial numbers')
  WHERE NOT EXISTS (
    SELECT 1 FROM product_variants v
    JOIN serial_settings s ON s.product_id = v.product_id
    WHERE v.variant_id = NEW.variant_id AND s.tracks_serials = 1);

  SELECT RAISE(ABORT, 'a serial number starting PENDING-SERIAL- is only made by StorePro')
  WHERE NEW.serial_primary LIKE 'PENDING-SERIAL-%'
    AND NEW.serial_primary <> 'PENDING-SERIAL-' || NEW.serial_unit_id;

  SELECT RAISE(ABORT, 'a second identifier needs a 15-digit IMEI as the first')
  WHERE NEW.serial_secondary IS NOT NULL
    AND (length(NEW.serial_primary) <> 15 OR NEW.serial_primary GLOB '*[^0-9]*');

  SELECT RAISE(ABORT, 'the second identifier must differ from the first')
  WHERE NEW.serial_secondary IS NOT NULL AND NEW.serial_secondary = NEW.serial_primary;

  -- IMEI-shaped primary: unique store-wide, in either slot.
  SELECT RAISE(ABORT, 'serial number already belongs to another device')
  WHERE length(NEW.serial_primary) = 15 AND NEW.serial_primary NOT GLOB '*[^0-9]*'
    AND (EXISTS (SELECT 1 FROM v_serial_current c
                 WHERE c.serial_primary = NEW.serial_primary
                   AND c.serial_unit_id <> NEW.serial_unit_id)
      OR EXISTS (SELECT 1 FROM v_serial_current c
                 WHERE c.serial_secondary = NEW.serial_primary
                   AND c.serial_unit_id <> NEW.serial_unit_id));

  -- Any other primary: unique within its product.
  SELECT RAISE(ABORT, 'serial number already belongs to another device of this product')
  WHERE NOT (length(NEW.serial_primary) = 15 AND NEW.serial_primary NOT GLOB '*[^0-9]*')
    AND EXISTS (SELECT 1 FROM v_serial_current c
                JOIN product_variants cv ON cv.variant_id = c.variant_id
                WHERE c.serial_primary = NEW.serial_primary
                  AND c.serial_unit_id <> NEW.serial_unit_id
                  AND cv.product_id = (SELECT product_id FROM product_variants
                                       WHERE variant_id = NEW.variant_id));

  -- The second identifier is always IMEI-shaped: unique store-wide, in either slot.
  SELECT RAISE(ABORT, 'second identifier already belongs to another device')
  WHERE NEW.serial_secondary IS NOT NULL
    AND (EXISTS (SELECT 1 FROM v_serial_current c
                 WHERE c.serial_primary = NEW.serial_secondary
                   AND c.serial_unit_id <> NEW.serial_unit_id)
      OR EXISTS (SELECT 1 FROM v_serial_current c
                 WHERE c.serial_secondary = NEW.serial_secondary
                   AND c.serial_unit_id <> NEW.serial_unit_id));
END;

-- ===========================================================================
-- 7. A new history entry
-- ===========================================================================

-- Legal steps only, and the entry must agree with the document it names. This is what
-- stops one device being sold twice or returned twice, and what keeps stock equal to the
-- devices on the shelf even if a service has a bug. The rules for the 0022 event types
-- are unchanged, except that a device held under a sale line through a warranty
-- replacement is treated like one sold on it, and a device with an open claim can't be
-- returned or have its sale voided.
CREATE TRIGGER serial_events_rules BEFORE INSERT ON serial_events
BEGIN
  -- Where the device is now. NULL means it has no history yet.
  SELECT RAISE(ABORT, 'this step is not allowed for the device in its current status')
  WHERE NOT (
    CASE NEW.event_type
      WHEN 'RECEIVED' THEN
        NOT EXISTS (SELECT 1 FROM v_serial_status WHERE serial_unit_id = NEW.serial_unit_id)
      WHEN 'ADJUSTED_IN' THEN
        NOT EXISTS (SELECT 1 FROM v_serial_status WHERE serial_unit_id = NEW.serial_unit_id)
        OR EXISTS (SELECT 1 FROM v_serial_status
                   WHERE serial_unit_id = NEW.serial_unit_id AND status = 'FAULTY')
      WHEN 'WARRANTY_REPLACEMENT_IN' THEN
        NOT EXISTS (SELECT 1 FROM serial_events WHERE serial_unit_id = NEW.serial_unit_id)
      WHEN 'SERIAL_CORRECTED' THEN 1
      WHEN 'SOLD' THEN EXISTS (SELECT 1 FROM v_serial_status
                               WHERE serial_unit_id = NEW.serial_unit_id AND status = 'IN_STOCK')
      WHEN 'ADJUSTED_OUT' THEN EXISTS (SELECT 1 FROM v_serial_status
                               WHERE serial_unit_id = NEW.serial_unit_id AND status = 'IN_STOCK')
      WHEN 'RETURNED_TO_SUPPLIER' THEN EXISTS (SELECT 1 FROM v_serial_status
                               WHERE serial_unit_id = NEW.serial_unit_id AND status = 'IN_STOCK')
      WHEN 'FAULTY_WRITTEN_OFF' THEN EXISTS (SELECT 1 FROM v_serial_status
                               WHERE serial_unit_id = NEW.serial_unit_id AND status = 'FAULTY')
      WHEN 'FAULTY_TO_SUPPLIER' THEN EXISTS (SELECT 1 FROM v_serial_status
                               WHERE serial_unit_id = NEW.serial_unit_id AND status = 'FAULTY')
      -- A reversal undoes the way the device went out, and only that way.
      WHEN 'SUPPLIER_RETURN_REVERSED' THEN EXISTS (
        SELECT 1 FROM v_serial_status st JOIN serial_events o ON o.serial_event_id = st.status_event_id
        WHERE st.serial_unit_id = NEW.serial_unit_id AND o.event_type = 'RETURNED_TO_SUPPLIER')
      WHEN 'FAULTY_SUPPLIER_RETURN_REVERSED' THEN EXISTS (
        SELECT 1 FROM v_serial_status st JOIN serial_events o ON o.serial_event_id = st.status_event_id
        WHERE st.serial_unit_id = NEW.serial_unit_id AND o.event_type = 'FAULTY_TO_SUPPLIER')
      ELSE -- SALE_VOIDED, the three RETURNED_* steps and WARRANTY_REPLACED_OUT start from SOLD
        EXISTS (SELECT 1 FROM v_serial_status
                WHERE serial_unit_id = NEW.serial_unit_id AND status = 'SOLD')
    END);

  -- A correction cannot come before the device has any history at all.
  SELECT RAISE(ABORT, 'the device has no history yet')
  WHERE NEW.event_type = 'SERIAL_CORRECTED'
    AND NOT EXISTS (SELECT 1 FROM serial_events WHERE serial_unit_id = NEW.serial_unit_id);

  -- A device with a placeholder serial comes in, or goes out, only with a reason.
  SELECT RAISE(ABORT, 'a device with no serial number needs a reason')
  WHERE NEW.event_type IN ('RECEIVED', 'ADJUSTED_IN', 'SOLD', 'WARRANTY_REPLACEMENT_IN')
    AND NEW.reason IS NULL
    AND (SELECT serial_primary FROM v_serial_current
         WHERE serial_unit_id = NEW.serial_unit_id) LIKE 'PENDING-SERIAL-%';

  -- ---- Receiving: the line is for this device's variant, and has room for it ----
  SELECT RAISE(ABORT, 'the receipt line is for a different product')
  WHERE NEW.event_type = 'RECEIVED'
    AND (SELECT variant_id FROM goods_receipt_items
         WHERE goods_receipt_item_id = NEW.goods_receipt_item_id)
        IS NOT (SELECT variant_id FROM serial_units WHERE serial_unit_id = NEW.serial_unit_id);
  SELECT RAISE(ABORT, 'more serial numbers than the receipt line quantity')
  WHERE NEW.event_type = 'RECEIVED'
    AND 1000 * (1 + (SELECT count(*) FROM serial_events
                     WHERE goods_receipt_item_id = NEW.goods_receipt_item_id))
        > (SELECT quantity_milli FROM goods_receipt_items
           WHERE goods_receipt_item_id = NEW.goods_receipt_item_id);

  -- ---- Adjusting: the direction and the product agree with the adjustment line ----
  SELECT RAISE(ABORT, 'the adjustment line is for a different product')
  WHERE NEW.event_type IN ('ADJUSTED_IN', 'ADJUSTED_OUT')
    AND (SELECT variant_id FROM stock_adjustment_items
         WHERE stock_adjustment_item_id = NEW.stock_adjustment_item_id)
        IS NOT (SELECT variant_id FROM serial_units WHERE serial_unit_id = NEW.serial_unit_id);
  SELECT RAISE(ABORT, 'the adjustment line does not add stock')
  WHERE NEW.event_type = 'ADJUSTED_IN'
    AND (SELECT quantity_delta_milli FROM stock_adjustment_items
         WHERE stock_adjustment_item_id = NEW.stock_adjustment_item_id) <= 0;
  SELECT RAISE(ABORT, 'the adjustment line does not remove stock')
  WHERE NEW.event_type = 'ADJUSTED_OUT'
    AND (SELECT quantity_delta_milli FROM stock_adjustment_items
         WHERE stock_adjustment_item_id = NEW.stock_adjustment_item_id) >= 0;
  SELECT RAISE(ABORT, 'more serial numbers than the adjustment line quantity')
  WHERE NEW.event_type IN ('ADJUSTED_IN', 'ADJUSTED_OUT')
    AND 1000 * (1 + (SELECT count(*) FROM serial_events
                     WHERE stock_adjustment_item_id = NEW.stock_adjustment_item_id))
        > abs((SELECT quantity_delta_milli FROM stock_adjustment_items
               WHERE stock_adjustment_item_id = NEW.stock_adjustment_item_id));

  -- ---- Selling: the sale line is for this device's variant, and has room for it ----
  SELECT RAISE(ABORT, 'the sale line is for a different product')
  WHERE NEW.event_type = 'SOLD'
    AND (SELECT variant_id FROM sale_items WHERE sale_item_id = NEW.sale_item_id)
        IS NOT (SELECT variant_id FROM serial_units WHERE serial_unit_id = NEW.serial_unit_id);
  SELECT RAISE(ABORT, 'more serial numbers than the sale line quantity')
  WHERE NEW.event_type = 'SOLD'
    AND 1000 * (1 + (SELECT count(*) FROM serial_events
                     WHERE sale_item_id = NEW.sale_item_id AND event_type = 'SOLD'))
        > (SELECT quantity_milli FROM sale_items WHERE sale_item_id = NEW.sale_item_id);

  -- ---- An open warranty claim: the device is at the service centre or on its way ----
  SELECT RAISE(ABORT, 'the device has an open warranty claim')
  WHERE NEW.event_type IN ('SALE_VOIDED', 'RETURNED_RESTOCK', 'RETURNED_FAULTY',
                           'RETURNED_WRITTEN_OFF')
    AND EXISTS (SELECT 1 FROM v_warranty_claim_status
                WHERE serial_unit_id = NEW.serial_unit_id
                  AND status NOT IN ('HANDED_BACK', 'CANCELLED'));

  -- ---- Voiding: the sale was voided, and the device is held under that line ----
  SELECT RAISE(ABORT, 'the device was not sold on this sale line')
  WHERE NEW.event_type = 'SALE_VOIDED'
    AND NEW.sale_item_id IS NOT (SELECT sale_item_id FROM serial_events
                                 WHERE serial_unit_id = NEW.serial_unit_id
                                   AND event_type IN ('SOLD', 'WARRANTY_REPLACEMENT_IN')
                                 ORDER BY serial_event_id DESC LIMIT 1);
  SELECT RAISE(ABORT, 'the sale has not been voided')
  WHERE NEW.event_type = 'SALE_VOIDED'
    AND NOT EXISTS (SELECT 1 FROM sale_voids
                    WHERE sale_id = (SELECT sale_id FROM sale_items
                                     WHERE sale_item_id = NEW.sale_item_id));

  -- ---- Returning: on the invoice that sold it, as the return line says ----
  SELECT RAISE(ABORT, 'a device can only be returned on the invoice that sold it')
  WHERE NEW.event_type IN ('RETURNED_RESTOCK', 'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF')
    AND (SELECT sale_item_id FROM sale_return_items
         WHERE sale_return_item_id = NEW.sale_return_item_id)
        IS NOT (SELECT sale_item_id FROM serial_events
                WHERE serial_unit_id = NEW.serial_unit_id
                  AND event_type IN ('SOLD', 'WARRANTY_REPLACEMENT_IN')
                ORDER BY serial_event_id DESC LIMIT 1);
  SELECT RAISE(ABORT, 'what happens to the device does not match the return line')
  WHERE NEW.event_type IN ('RETURNED_RESTOCK', 'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF')
    AND (SELECT disposition FROM sale_return_items
         WHERE sale_return_item_id = NEW.sale_return_item_id)
        IS NOT CASE NEW.event_type
                 WHEN 'RETURNED_RESTOCK' THEN 'restock'
                 WHEN 'RETURNED_FAULTY' THEN 'quarantine'
                 ELSE 'write_off'
               END;
  SELECT RAISE(ABORT, 'more serial numbers than the return line quantity')
  WHERE NEW.event_type IN ('RETURNED_RESTOCK', 'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF')
    AND 1000 * (1 + (SELECT count(*) FROM serial_events
                     WHERE sale_return_item_id = NEW.sale_return_item_id))
        > (SELECT quantity_milli FROM sale_return_items
           WHERE sale_return_item_id = NEW.sale_return_item_id);

  -- ---- Back to the supplier: on the bill line the device came in on (D6) ----
  SELECT RAISE(ABORT, 'a device that did not come in on a supplier bill cannot go back to a supplier')
  WHERE NEW.event_type IN ('RETURNED_TO_SUPPLIER', 'FAULTY_TO_SUPPLIER')
    AND NOT EXISTS (SELECT 1 FROM serial_events
                    WHERE serial_unit_id = NEW.serial_unit_id AND event_type = 'RECEIVED');
  SELECT RAISE(ABORT, 'the device did not come in on this bill line')
  WHERE NEW.event_type IN ('RETURNED_TO_SUPPLIER', 'FAULTY_TO_SUPPLIER')
    AND (SELECT goods_receipt_item_id FROM supplier_credit_note_items
         WHERE supplier_credit_note_item_id = NEW.supplier_credit_note_item_id)
        IS NOT (SELECT goods_receipt_item_id FROM serial_events
                WHERE serial_unit_id = NEW.serial_unit_id AND event_type = 'RECEIVED');
  SELECT RAISE(ABORT, 'a reversed credit note cannot be changed')
  WHERE NEW.event_type IN ('RETURNED_TO_SUPPLIER', 'FAULTY_TO_SUPPLIER')
    AND EXISTS (SELECT 1 FROM supplier_ledger_entries
                WHERE reverses_supplier_credit_note_id =
                      (SELECT supplier_credit_note_id FROM supplier_credit_note_items
                       WHERE supplier_credit_note_item_id = NEW.supplier_credit_note_item_id));
  SELECT RAISE(ABORT, 'more serial numbers than the purchase return line quantity')
  WHERE NEW.event_type IN ('RETURNED_TO_SUPPLIER', 'FAULTY_TO_SUPPLIER')
    AND 1000 * (1 + (SELECT count(*) FROM serial_events
                     WHERE supplier_credit_note_item_id = NEW.supplier_credit_note_item_id
                       AND event_type IN ('RETURNED_TO_SUPPLIER', 'FAULTY_TO_SUPPLIER')))
        > (SELECT quantity_milli FROM supplier_credit_note_items
           WHERE supplier_credit_note_item_id = NEW.supplier_credit_note_item_id);

  -- ---- Reversing a purchase return: the same line, and the note was reversed ----
  SELECT RAISE(ABORT, 'the device did not go back on this purchase return')
  WHERE NEW.event_type IN ('SUPPLIER_RETURN_REVERSED', 'FAULTY_SUPPLIER_RETURN_REVERSED')
    AND NEW.supplier_credit_note_item_id IS NOT (
      SELECT o.supplier_credit_note_item_id FROM v_serial_status st
      JOIN serial_events o ON o.serial_event_id = st.status_event_id
      WHERE st.serial_unit_id = NEW.serial_unit_id);
  SELECT RAISE(ABORT, 'the purchase return has not been reversed')
  WHERE NEW.event_type IN ('SUPPLIER_RETURN_REVERSED', 'FAULTY_SUPPLIER_RETURN_REVERSED')
    AND NOT EXISTS (SELECT 1 FROM supplier_ledger_entries
                    WHERE reverses_supplier_credit_note_id =
                          (SELECT supplier_credit_note_id FROM supplier_credit_note_items
                           WHERE supplier_credit_note_item_id = NEW.supplier_credit_note_item_id));

  -- ---- Warranty replacement: the claimed device goes out, the new one comes in ----
  SELECT RAISE(ABORT, 'the warranty claim is for a different device')
  WHERE NEW.event_type = 'WARRANTY_REPLACED_OUT'
    AND (SELECT serial_unit_id FROM warranty_claims
         WHERE warranty_claim_id = NEW.warranty_claim_id) IS NOT NEW.serial_unit_id;
  SELECT RAISE(ABORT, 'the warranty claim is not with the service centre')
  WHERE NEW.event_type IN ('WARRANTY_REPLACED_OUT', 'WARRANTY_REPLACEMENT_IN')
    AND NOT EXISTS (SELECT 1 FROM v_warranty_claim_status
                    WHERE warranty_claim_id = NEW.warranty_claim_id AND status = 'SENT');
  SELECT RAISE(ABORT, 'the claimed device must be replaced out first')
  WHERE NEW.event_type = 'WARRANTY_REPLACEMENT_IN'
    AND NOT EXISTS (SELECT 1 FROM serial_events
                    WHERE warranty_claim_id = NEW.warranty_claim_id
                      AND event_type = 'WARRANTY_REPLACED_OUT');
  SELECT RAISE(ABORT, 'the warranty claim already has a replacement device')
  WHERE NEW.event_type = 'WARRANTY_REPLACEMENT_IN'
    AND EXISTS (SELECT 1 FROM serial_events
                WHERE warranty_claim_id = NEW.warranty_claim_id
                  AND event_type = 'WARRANTY_REPLACEMENT_IN');
  SELECT RAISE(ABORT, 'a replacement device is held under the sale line of its claim')
  WHERE NEW.event_type = 'WARRANTY_REPLACEMENT_IN'
    AND NEW.sale_item_id IS NOT (SELECT sale_item_id FROM warranty_claims
                                 WHERE warranty_claim_id = NEW.warranty_claim_id);

  -- ---- Correcting a serial number: the same rules as a new device ----
  SELECT RAISE(ABORT, 'a serial number starting PENDING-SERIAL- is only made by StorePro')
  WHERE NEW.event_type = 'SERIAL_CORRECTED' AND NEW.new_serial_primary LIKE 'PENDING-SERIAL-%';

  SELECT RAISE(ABORT, 'a second identifier needs a 15-digit IMEI as the first')
  WHERE NEW.event_type = 'SERIAL_CORRECTED' AND NEW.new_serial_secondary IS NOT NULL
    AND (length(NEW.new_serial_primary) <> 15 OR NEW.new_serial_primary GLOB '*[^0-9]*');

  SELECT RAISE(ABORT, 'the second identifier must differ from the first')
  WHERE NEW.event_type = 'SERIAL_CORRECTED' AND NEW.new_serial_secondary IS NOT NULL
    AND NEW.new_serial_secondary = NEW.new_serial_primary;

  SELECT RAISE(ABORT, 'serial number already belongs to another device')
  WHERE NEW.event_type = 'SERIAL_CORRECTED'
    AND length(NEW.new_serial_primary) = 15 AND NEW.new_serial_primary NOT GLOB '*[^0-9]*'
    AND (EXISTS (SELECT 1 FROM v_serial_current c
                 WHERE c.serial_primary = NEW.new_serial_primary
                   AND c.serial_unit_id <> NEW.serial_unit_id)
      OR EXISTS (SELECT 1 FROM v_serial_current c
                 WHERE c.serial_secondary = NEW.new_serial_primary
                   AND c.serial_unit_id <> NEW.serial_unit_id));

  SELECT RAISE(ABORT, 'serial number already belongs to another device of this product')
  WHERE NEW.event_type = 'SERIAL_CORRECTED'
    AND NOT (length(NEW.new_serial_primary) = 15 AND NEW.new_serial_primary NOT GLOB '*[^0-9]*')
    AND EXISTS (SELECT 1 FROM v_serial_current c
                JOIN product_variants cv ON cv.variant_id = c.variant_id
                WHERE c.serial_primary = NEW.new_serial_primary
                  AND c.serial_unit_id <> NEW.serial_unit_id
                  AND cv.product_id = (SELECT v.product_id FROM serial_units u
                                       JOIN product_variants v ON v.variant_id = u.variant_id
                                       WHERE u.serial_unit_id = NEW.serial_unit_id));

  SELECT RAISE(ABORT, 'second identifier already belongs to another device')
  WHERE NEW.event_type = 'SERIAL_CORRECTED' AND NEW.new_serial_secondary IS NOT NULL
    AND (EXISTS (SELECT 1 FROM v_serial_current c
                 WHERE c.serial_primary = NEW.new_serial_secondary
                   AND c.serial_unit_id <> NEW.serial_unit_id)
      OR EXISTS (SELECT 1 FROM v_serial_current c
                 WHERE c.serial_secondary = NEW.new_serial_secondary
                   AND c.serial_unit_id <> NEW.serial_unit_id));
END;

-- ===========================================================================
-- 8. Rules for claims
-- ===========================================================================

-- A claim is on a device the customer has, under the sale line it is held on, and a
-- device has at most one claim that is not finished.
CREATE TRIGGER warranty_claims_rules BEFORE INSERT ON warranty_claims
BEGIN
  SELECT RAISE(ABORT, 'a warranty claim needs a device that has been sold')
  WHERE NOT EXISTS (SELECT 1 FROM v_serial_status
                    WHERE serial_unit_id = NEW.serial_unit_id AND status = 'SOLD');
  SELECT RAISE(ABORT, 'the device was not sold on this sale line')
  WHERE NEW.sale_item_id IS NOT (SELECT sale_item_id FROM serial_events
                                 WHERE serial_unit_id = NEW.serial_unit_id
                                   AND event_type IN ('SOLD', 'WARRANTY_REPLACEMENT_IN')
                                 ORDER BY serial_event_id DESC LIMIT 1);
  SELECT RAISE(ABORT, 'the device already has an open warranty claim')
  WHERE EXISTS (SELECT 1 FROM v_warranty_claim_status
                WHERE serial_unit_id = NEW.serial_unit_id
                  AND status NOT IN ('HANDED_BACK', 'CANCELLED'));
END;

-- Legal steps only. A replacement is recorded on the device history first (both
-- events), then the REPLACED step that names the new device.
CREATE TRIGGER warranty_claim_events_rules BEFORE INSERT ON warranty_claim_events
BEGIN
  SELECT RAISE(ABORT, 'this step is not allowed for the warranty claim in its current status')
  WHERE NOT (
    SELECT CASE NEW.event_type
             WHEN 'SENT' THEN st.status = 'OPEN'
             WHEN 'CANCELLED' THEN st.status = 'OPEN'
             WHEN 'REJECTED' THEN st.status IN ('OPEN', 'SENT')
             WHEN 'REPAIRED' THEN st.status = 'SENT'
             WHEN 'REPLACED' THEN st.status = 'SENT'
             ELSE st.status IN ('REPAIRED', 'REPLACED', 'REJECTED')  -- HANDED_BACK
           END
    FROM v_warranty_claim_status st
    WHERE st.warranty_claim_id = NEW.warranty_claim_id);
  SELECT RAISE(ABORT, 'the claimed device has not been replaced out')
  WHERE NEW.event_type = 'REPLACED'
    AND NOT EXISTS (SELECT 1 FROM serial_events
                    WHERE warranty_claim_id = NEW.warranty_claim_id
                      AND event_type = 'WARRANTY_REPLACED_OUT');
  SELECT RAISE(ABORT, 'the replacement device did not come in on this claim')
  WHERE NEW.event_type = 'REPLACED'
    AND NOT EXISTS (SELECT 1 FROM serial_events
                    WHERE warranty_claim_id = NEW.warranty_claim_id
                      AND event_type = 'WARRANTY_REPLACEMENT_IN'
                      AND serial_unit_id = NEW.replacement_serial_unit_id);
END;

-- ===========================================================================
-- 9. Claim numbers (WCL000001)
-- ===========================================================================

CREATE TABLE document_sequences_new (
  document_type TEXT PRIMARY KEY CHECK (document_type IN (
    'sale_invoice', 'sale_return', 'purchase_order', 'goods_receipt', 'stock_adjustment',
    'supplier_payment', 'supplier_credit_note', 'customer_receipt', 'purchase_return',
    'warranty_claim'
  )),
  prefix        TEXT NOT NULL,
  next_number   INTEGER NOT NULL DEFAULT 1 CHECK (next_number >= 1),
  min_digits    INTEGER NOT NULL DEFAULT 6 CHECK (min_digits BETWEEN 1 AND 12)
) STRICT;

INSERT INTO document_sequences_new (document_type, prefix, next_number, min_digits)
SELECT document_type, prefix, next_number, min_digits FROM document_sequences;

DROP TABLE document_sequences;
ALTER TABLE document_sequences_new RENAME TO document_sequences;

INSERT INTO document_sequences (document_type, prefix) VALUES ('warranty_claim', 'WCL');

-- ===========================================================================
-- 10. Permission (D3)
-- ===========================================================================

-- The code and description match src/shared/permissions.ts exactly; a test fails if
-- they drift. Opening a claim needs only the right to sell; every later step, and a
-- claim out of warranty, needs warranty.manage. A cashier asks a manager to approve.
INSERT INTO permissions (permission_code, description) VALUES
  ('warranty.manage', 'Send, close and replace warranty claims');

INSERT INTO role_permissions (role_id, permission_code)
SELECT r.role_id, 'warranty.manage'
FROM roles r
WHERE r.role_code IN ('administrator', 'manager');
