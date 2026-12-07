-- M25-01: serial numbers for the Electronics module (Release 1.2).
--
-- The design is in docs/electronics.md (§3 to §6). Everything here is new: no core
-- table, view or trigger is changed, and a store that never tracks a serial number
-- keeps these tables empty.
--
--  * serial_settings        per product: does it carry serial numbers, and its warranty
--  * serial_units           one row per physical device, as first entered. Never edited.
--  * serial_events          the history of every device. Append-only. A device's status
--                           is worked out from its latest event, never stored.
--  * sale_item_warranties   the warranty months copied onto a sale line at checkout
--  * held_bill_item_serials the serials picked on a held bill (no reservation)
--
-- Views: v_serial_current (the identifiers a device has now), v_serial_status,
-- v_serial_warranty and v_serial_stock_parity (must always be empty).
--
-- The rules that must hold even if a service has a bug are triggers on these tables
-- only: a device cannot be sold twice or returned twice, a return must be on the
-- invoice that sold the device, serial numbers are unique, and a history entry must
-- agree with the document it names (the same variant, and no more devices than the
-- document's quantity).

-- ===========================================================================
-- Per product settings
-- ===========================================================================

CREATE TABLE serial_settings (
  product_id      INTEGER PRIMARY KEY REFERENCES products (product_id),
  tracks_serials  INTEGER NOT NULL CHECK (tracks_serials IN (0, 1)),
  warranty_months INTEGER NOT NULL DEFAULT 0 CHECK (warranty_months BETWEEN 0 AND 120)
) STRICT;

-- ===========================================================================
-- Devices
-- ===========================================================================

-- The values here are as first entered. Later corrections are events (SERIAL_CORRECTED);
-- use v_serial_current for what a device is called now.
CREATE TABLE serial_units (
  serial_unit_id   INTEGER PRIMARY KEY,
  variant_id       INTEGER NOT NULL REFERENCES product_variants (variant_id),
  serial_primary   TEXT NOT NULL CHECK (length(serial_primary) BETWEEN 3 AND 64),
  -- A second IMEI (a Dual-SIM phone): exactly 15 digits.
  serial_secondary TEXT CHECK (serial_secondary IS NULL OR
                               (length(serial_secondary) = 15 AND serial_secondary NOT GLOB '*[^0-9]*')),
  created_at       INTEGER NOT NULL
) STRICT;

CREATE INDEX serial_units_variant_id ON serial_units (variant_id);
CREATE INDEX serial_units_serial_primary ON serial_units (serial_primary);
CREATE INDEX serial_units_serial_secondary ON serial_units (serial_secondary)
  WHERE serial_secondary IS NOT NULL;

-- ===========================================================================
-- History
-- ===========================================================================

CREATE TABLE serial_events (
  -- The order of the ids is the order of the events.
  serial_event_id          INTEGER PRIMARY KEY,
  serial_unit_id           INTEGER NOT NULL REFERENCES serial_units (serial_unit_id),
  event_type               TEXT NOT NULL CHECK (event_type IN (
                             'RECEIVED', 'ADJUSTED_IN', 'SOLD', 'SALE_VOIDED',
                             'RETURNED_RESTOCK', 'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF',
                             'ADJUSTED_OUT', 'FAULTY_WRITTEN_OFF', 'SERIAL_CORRECTED')),
  occurred_at              INTEGER NOT NULL,
  by_user_id               INTEGER NOT NULL REFERENCES users (user_id),
  approved_by_user_id      INTEGER REFERENCES users (user_id),
  goods_receipt_item_id    INTEGER REFERENCES goods_receipt_items (goods_receipt_item_id),
  stock_adjustment_item_id INTEGER REFERENCES stock_adjustment_items (stock_adjustment_item_id),
  sale_item_id             INTEGER REFERENCES sale_items (sale_item_id),
  sale_return_item_id      INTEGER REFERENCES sale_return_items (sale_return_item_id),
  return_condition         TEXT CHECK (return_condition IN ('sealed', 'opened', 'faulty')),
  -- SERIAL_CORRECTED only. Both are given together; a NULL secondary removes it.
  new_serial_primary       TEXT CHECK (new_serial_primary IS NULL OR
                                       length(new_serial_primary) BETWEEN 3 AND 64),
  new_serial_secondary     TEXT CHECK (new_serial_secondary IS NULL OR
                                       (length(new_serial_secondary) = 15 AND
                                        new_serial_secondary NOT GLOB '*[^0-9]*')),
  reason                   TEXT CHECK (reason IS NULL OR length(trim(reason)) > 0),

  -- Each event type names exactly one kind of document, and no other. Several optional
  -- links in one table is a deliberate exception to data-model.md principle 5: this
  -- CHECK says which one each type needs, so it is never an open "one of these".
  CHECK (
    (event_type = 'RECEIVED'
       AND goods_receipt_item_id IS NOT NULL AND stock_adjustment_item_id IS NULL
       AND sale_item_id IS NULL AND sale_return_item_id IS NULL)
    OR (event_type IN ('ADJUSTED_IN', 'ADJUSTED_OUT')
       AND stock_adjustment_item_id IS NOT NULL AND goods_receipt_item_id IS NULL
       AND sale_item_id IS NULL AND sale_return_item_id IS NULL)
    OR (event_type IN ('SOLD', 'SALE_VOIDED')
       AND sale_item_id IS NOT NULL AND goods_receipt_item_id IS NULL
       AND stock_adjustment_item_id IS NULL AND sale_return_item_id IS NULL)
    OR (event_type IN ('RETURNED_RESTOCK', 'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF')
       AND sale_return_item_id IS NOT NULL AND goods_receipt_item_id IS NULL
       AND stock_adjustment_item_id IS NULL AND sale_item_id IS NULL)
    OR (event_type IN ('FAULTY_WRITTEN_OFF', 'SERIAL_CORRECTED')
       AND goods_receipt_item_id IS NULL AND stock_adjustment_item_id IS NULL
       AND sale_item_id IS NULL AND sale_return_item_id IS NULL)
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
CREATE INDEX serial_events_new_serial_primary ON serial_events (new_serial_primary)
  WHERE new_serial_primary IS NOT NULL;
CREATE INDEX serial_events_new_serial_secondary ON serial_events (new_serial_secondary)
  WHERE new_serial_secondary IS NOT NULL;

-- ===========================================================================
-- Warranty on a sale line, and serials on a held bill
-- ===========================================================================

-- The months depend on the sale line, not on a device, so they live here. Copied at
-- checkout: changing the product later never changes a device already sold.
CREATE TABLE sale_item_warranties (
  sale_item_id    INTEGER PRIMARY KEY REFERENCES sale_items (sale_item_id),
  warranty_months INTEGER NOT NULL CHECK (warranty_months BETWEEN 0 AND 120)
) STRICT;

-- No reservation: two held bills may name the same device, so the serial is checked
-- again when the bill is resumed and again inside checkout.
CREATE TABLE held_bill_item_serials (
  held_bill_item_id INTEGER NOT NULL REFERENCES held_bill_items (held_bill_item_id) ON DELETE CASCADE,
  serial_unit_id    INTEGER NOT NULL REFERENCES serial_units (serial_unit_id),
  PRIMARY KEY (held_bill_item_id, serial_unit_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX held_bill_item_serials_serial_unit_id ON held_bill_item_serials (serial_unit_id);

-- ===========================================================================
-- Views: the only definitions of these facts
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
-- IN_STOCK, SOLD, FAULTY or WRITTEN_OFF.
CREATE VIEW v_serial_status AS
SELECT e.serial_unit_id,
       CASE e.event_type
         WHEN 'SOLD' THEN 'SOLD'
         WHEN 'RETURNED_FAULTY' THEN 'FAULTY'
         WHEN 'RETURNED_WRITTEN_OFF' THEN 'WRITTEN_OFF'
         WHEN 'ADJUSTED_OUT' THEN 'WRITTEN_OFF'
         WHEN 'FAULTY_WRITTEN_OFF' THEN 'WRITTEN_OFF'
         ELSE 'IN_STOCK'              -- RECEIVED, ADJUSTED_IN, SALE_VOIDED, RETURNED_RESTOCK
       END AS status,
       e.serial_event_id AS status_event_id,
       e.occurred_at AS status_at
FROM serial_events e
WHERE e.event_type <> 'SERIAL_CORRECTED'
  AND e.serial_event_id = (SELECT max(m.serial_event_id) FROM serial_events m
                           WHERE m.serial_unit_id = e.serial_unit_id
                             AND m.event_type <> 'SERIAL_CORRECTED');

-- Sales that give an active warranty. A SOLD event that was later followed by a void or
-- by a return of the same device is not listed. The end date is worked out in code.
CREATE VIEW v_serial_warranty AS
SELECT e.serial_unit_id, e.sale_item_id, si.sale_id, s.invoice_number,
       s.completed_at AS sold_at, w.warranty_months
FROM serial_events e
JOIN sale_items si ON si.sale_item_id = e.sale_item_id
JOIN sales s ON s.sale_id = si.sale_id
JOIN sale_item_warranties w ON w.sale_item_id = e.sale_item_id
WHERE e.event_type = 'SOLD'
  AND NOT EXISTS (SELECT 1 FROM serial_events later
                  WHERE later.serial_unit_id = e.serial_unit_id
                    AND later.serial_event_id > e.serial_event_id
                    AND later.event_type IN ('SALE_VOIDED', 'RETURNED_RESTOCK',
                                             'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF'));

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

-- ===========================================================================
-- Append-only
-- ===========================================================================

CREATE TRIGGER serial_units_immutable_update BEFORE UPDATE ON serial_units
BEGIN SELECT RAISE(ABORT, 'serial_units are immutable; add a correction to the history'); END;
CREATE TRIGGER serial_units_immutable_delete BEFORE DELETE ON serial_units
BEGIN SELECT RAISE(ABORT, 'serial_units are immutable'); END;

CREATE TRIGGER serial_events_immutable_update BEFORE UPDATE ON serial_events
BEGIN SELECT RAISE(ABORT, 'serial_events are immutable; add a new entry that points at the old one'); END;
CREATE TRIGGER serial_events_immutable_delete BEFORE DELETE ON serial_events
BEGIN SELECT RAISE(ABORT, 'serial_events are immutable'); END;

CREATE TRIGGER sale_item_warranties_immutable_update BEFORE UPDATE ON sale_item_warranties
BEGIN SELECT RAISE(ABORT, 'sale_item_warranties are immutable'); END;
CREATE TRIGGER sale_item_warranties_immutable_delete BEFORE DELETE ON sale_item_warranties
BEGIN SELECT RAISE(ABORT, 'sale_item_warranties are immutable'); END;

-- ===========================================================================
-- A new device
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
-- A new history entry
-- ===========================================================================

-- Legal steps only, and the entry must agree with the document it names. This is what
-- stops one device being sold twice or returned twice, and what keeps stock equal to the
-- devices on the shelf even if a service has a bug.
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
      WHEN 'SERIAL_CORRECTED' THEN 1
      WHEN 'SOLD' THEN EXISTS (SELECT 1 FROM v_serial_status
                               WHERE serial_unit_id = NEW.serial_unit_id AND status = 'IN_STOCK')
      WHEN 'ADJUSTED_OUT' THEN EXISTS (SELECT 1 FROM v_serial_status
                               WHERE serial_unit_id = NEW.serial_unit_id AND status = 'IN_STOCK')
      WHEN 'FAULTY_WRITTEN_OFF' THEN EXISTS (SELECT 1 FROM v_serial_status
                               WHERE serial_unit_id = NEW.serial_unit_id AND status = 'FAULTY')
      ELSE -- SALE_VOIDED and the three RETURNED_* steps all start from SOLD
        EXISTS (SELECT 1 FROM v_serial_status
                WHERE serial_unit_id = NEW.serial_unit_id AND status = 'SOLD')
    END);

  -- A correction cannot come before the device has any history at all.
  SELECT RAISE(ABORT, 'the device has no history yet')
  WHERE NEW.event_type = 'SERIAL_CORRECTED'
    AND NOT EXISTS (SELECT 1 FROM serial_events WHERE serial_unit_id = NEW.serial_unit_id);

  -- A device with a placeholder serial comes in, or goes out, only with a reason.
  SELECT RAISE(ABORT, 'a device with no serial number needs a reason')
  WHERE NEW.event_type IN ('RECEIVED', 'ADJUSTED_IN', 'SOLD') AND NEW.reason IS NULL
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

  -- ---- Voiding: the sale was voided, and the device was sold on that line ----
  SELECT RAISE(ABORT, 'the device was not sold on this sale line')
  WHERE NEW.event_type = 'SALE_VOIDED'
    AND NEW.sale_item_id IS NOT (SELECT sale_item_id FROM serial_events
                                 WHERE serial_unit_id = NEW.serial_unit_id AND event_type = 'SOLD'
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
                WHERE serial_unit_id = NEW.serial_unit_id AND event_type = 'SOLD'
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
-- Held bills
-- ===========================================================================

-- A serial on a held bill line must be a device of that line's variant.
CREATE TRIGGER held_bill_item_serials_rules BEFORE INSERT ON held_bill_item_serials
BEGIN
  SELECT RAISE(ABORT, 'the serial number is for a different product than the held bill line')
  WHERE (SELECT variant_id FROM held_bill_items WHERE held_bill_item_id = NEW.held_bill_item_id)
    IS NOT (SELECT variant_id FROM serial_units WHERE serial_unit_id = NEW.serial_unit_id);
END;
