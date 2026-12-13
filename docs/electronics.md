# Electronics: serial numbers and warranty

How StorePro will keep track of single devices (phones, TVs, laptops) by serial number or IMEI, and
how it will work out their warranty. This is the design for the Electronics module (module M25,
Release 1.2). It records the decisions of tasks `R12-01`, `R12-02` and `R12-04`. The decisions about
returning a device (`R12-03`) are in [`returns.md`](returns.md) §16.

**Release 1.2.2 (decided 2026-12-09, `R122-01`, not built yet):** warranty claims, sending devices
back to the supplier, and the two new statuses they need. The decisions are written into §2.2, §4,
§6.2, §10 and §11 below and marked _1.2.2_. The task list is
[`planning/RELEASE_1_2_2_TASKS.md`](planning/RELEASE_1_2_2_TASKS.md).

**Status (2026-12-07): the tables, views and triggers are built (`M25-01`, migration
`0022_electronics_serials.sql`); the serial service, the product switch, receiving, stock adjustments and counts, the Enable serial tracking flow and the CSV import use them (`M25-02` to `M25-05`). Billing, selling and voiding use them too (`M25-06`, `M25-07`), the receipt and invoice screen print them (`M25-08`), and a serial can be corrected (`M25-09`), and the lookup screen finds devices and shows their warranty (`M25-11`), and a device can be returned by serial number (`M25-13`), and so can an exchange (`M25-14`). A customer's account page and printed statement list the devices they bought with warranty end dates (`M25-16`). The device reports (devices in stock, warranty, devices sold) are on the Reports screen (`M19-16` to `M19-18`) and are checked against the stock report (`M19-19`). The definitions below are the
agreed design, written as sketches. The migration is the final word on exact column types and trigger
text. It differs from the sketches in three ways: `v_serial_current` is written as two branches
(`UNION ALL`) so a lookup by serial uses the indexes; the triggers also check that a history entry
names a line of the same product with room for the device, that a void follows a voided sale, and
that a return line's choice matches the event; and a new device is refused if its product does not
track serials.

## 1. What it does

A grocery store counts "10 phones of model X". An electronics shop also needs to know **which ten**,
because each device has its own serial number and its own warranty. With the module on:

- A device is **received** with its serial number (or two, for a Dual-SIM phone).
- A device is **sold** by serial number. The invoice shows the serial and the warranty end date.
- A device can be **looked up** by serial, IMEI, customer phone or invoice number.
- A device can be **returned**. A good one goes back on the shelf. A faulty one is kept apart and is
  never sold again by mistake.

Products with no serial number (cables, cases, chargers) are sold exactly as before. A store with the
module off sees nothing new (§9).

## 2. Decisions

### 2.1 Serial policy (R12-01)

| Question                        | Decision                                                                                                                                                                                                                                                                   |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How unique is a serial?         | **A standard serial is unique per product** (across all of its variants). **A 15-digit IMEI is unique across the whole store**, in both of its slots (§2.1.1). Uniqueness is checked against a device's _current_ identifiers (after any correction), whatever its status. |
| Is the IMEI check digit forced? | **No. StorePro warns and does not block.** A 15-digit value that fails the Luhn check digit test shows a warning, and the person confirms to go on. The confirmation is written in the audit entry.                                                                        |
| Dual-SIM phones                 | **One device record with two identifiers**: `serial_primary` and `serial_secondary`. Either one finds the device. They are sold, returned and corrected **together**, never one without the other.                                                                         |
| A device with no serial         | **Blocked by default.** Someone with `serial.override` may bring in, or sell, a device with no serial. A reason is required. This uses a placeholder unit (§7).                                                                                                            |

**2.1.1 Shape of an identifier**

- **Cleaning.** The value is trimmed and made upper-case. If, after removing spaces and hyphens, it is
  exactly 15 digits, those 15 digits are stored. Anything else is stored as typed (trimmed,
  upper-case). Spaces inside a value are refused.
- **Allowed.** 3 to 64 characters: letters, digits and `- / . _`.
- **IMEI-shaped** means exactly 15 digits. Only an IMEI-shaped value is checked with Luhn and only an
  IMEI-shaped value is unique store-wide.
- **Second identifier.** `serial_secondary` is allowed only when `serial_primary` is also IMEI-shaped,
  and must be IMEI-shaped itself. It must differ from the primary.
- **Reserved prefix.** A value starting `PENDING-SERIAL-` can only be created by StorePro for a
  placeholder (§7). Typing it, or correcting a serial to it, is refused.
- **Luhn** is not stored. One pure function works it out, so the screen and the import agree.

### 2.2 Warranty policy (R12-02)

- **Start.** The warranty starts on the **sale date** on the store's calendar.
- **Length.** It is **set per product, in whole months** (0 to 120). 0 means no warranty. The months
  are **copied onto the sale line at checkout** (`sale_item_warranties`). Changing the product later
  never changes a device already sold.
- **End date.** The last covered day is the **same date, that many months later**. If the month is
  shorter, the last day of that month is used: a sale on 31 January with 1 month ends on 28 February.
  A sale on 2026-12-07 with 12 months ends on 2027-12-07. One pure function works this out (like
  `returnWindowStatus`), so the screen, the invoice and the reports agree.
- **One warranty only.** There is one warranty length per product. StorePro does not keep a separate
  manufacturer warranty and store warranty.
- **Not in 1.2.** Paid **extended warranty** (it may need its own GST treatment, which waits for the
  GST practitioner) and **warranty claims** (`M25-15`) are postponed out of Release 1.2. Lookup shows
  the warranty end date and whether the device is _In warranty_ or _Expired_.
- **Warranty claims (_1.2.2_, decided 2026-12-09).** A claim records a problem with a sold device and
  how it ended: repaired, replaced or rejected. A claim that ends repaired or rejected changes no
  device status: the device belongs to the customer before and after.
  - **Out of warranty (D2).** A claim may be opened on a device whose warranty has ended, but only
    with `warranty.manage` and a reason. It is marked _Out of warranty_ on screen and in reports.
  - **Replacement comes from the service centre only (D1).** The new serial is recorded on the claim
    and never enters or leaves the shop's stock. A swap from the shop's own shelf is an **exchange**
    (`M25-14`), not a claim.
  - **Warranty of a replacement (D4).** The new device keeps the **same end date** as the original.
    Only if the service centre gives a fresh warranty does the person type a new end date, with a
    reason.
  - **Extended warranty (D9)** is still not in 1.2.2.
- **Voided and returned sales.** A sale that was voided, or whose device was returned, gives no active
  warranty (§5, `v_serial_warranty`).

## 3. Data model

Migration **`0022_electronics_serials.sql`** (`0020` is used by supplier returns, and `0021` by the Electronics permissions). Every
object is **new**. No core table, view or trigger is changed. All tables are `STRICT`; times are epoch
milliseconds; every foreign key column leads an index, as everywhere else
([`data-model.md`](data-model.md) §1).

```sql
-- Per product: does it carry serial numbers, and how long is its warranty?
CREATE TABLE serial_settings (
  product_id      INTEGER PRIMARY KEY REFERENCES products (product_id),
  tracks_serials  INTEGER NOT NULL CHECK (tracks_serials IN (0, 1)),
  warranty_months INTEGER NOT NULL DEFAULT 0 CHECK (warranty_months BETWEEN 0 AND 120)
) STRICT;

-- One row per physical device, as first entered. Never updated or deleted.
CREATE TABLE serial_units (
  serial_unit_id   INTEGER PRIMARY KEY,
  variant_id       INTEGER NOT NULL REFERENCES product_variants (variant_id),
  serial_primary   TEXT NOT NULL CHECK (length(serial_primary) BETWEEN 3 AND 64),
  serial_secondary TEXT CHECK (serial_secondary IS NULL OR
                               (length(serial_secondary) = 15 AND serial_secondary NOT GLOB '*[^0-9]*')),
  created_at       INTEGER NOT NULL
) STRICT;
-- indexes: variant_id; serial_primary; serial_secondary (where not null)

-- The history of every device. Append-only.
CREATE TABLE serial_events (
  serial_event_id          INTEGER PRIMARY KEY,   -- the order of the ids is the order of events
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
  new_serial_primary       TEXT,                  -- SERIAL_CORRECTED only
  new_serial_secondary     TEXT,                  -- SERIAL_CORRECTED only (NULL removes it)
  reason                   TEXT CHECK (reason IS NULL OR length(trim(reason)) > 0)
  -- CHECK: each event type has exactly the link in the table in §4 and no other link.
) STRICT;
-- indexes: serial_unit_id + serial_event_id; each link column; new_serial_primary; new_serial_secondary

-- The warranty months, copied onto the sale line at checkout. One row per tracked sale line.
CREATE TABLE sale_item_warranties (
  sale_item_id    INTEGER PRIMARY KEY REFERENCES sale_items (sale_item_id),
  warranty_months INTEGER NOT NULL CHECK (warranty_months BETWEEN 0 AND 120)
) STRICT;

-- Serials chosen on a held bill. No reservation: see §6.3.
CREATE TABLE held_bill_item_serials (
  held_bill_item_id INTEGER NOT NULL REFERENCES held_bill_items (held_bill_item_id) ON DELETE CASCADE,
  serial_unit_id    INTEGER NOT NULL REFERENCES serial_units (serial_unit_id),
  PRIMARY KEY (held_bill_item_id, serial_unit_id)
) STRICT, WITHOUT ROWID;
```

**Why these shapes.**

- **Why `warranty_months` is on its own table.** The months depend on the sale _line_, not on a serial
  unit, so they do not sit on the event or on the unit (third normal form, `data-model.md` §1).
- **Why the sale line link is on the event.** The `SOLD` event already names the sale line, so no
  separate sale-line-serial table is needed.
- **Tracked quantity.** A tracked product must track inventory (`v_stock_on_hand` only counts those)
  and must use a unit that does not allow fractions. A tracked sale line of quantity N has exactly N
  `SOLD` events.
- **The event table's links.** Several optional links in one table is a deliberate exception to
  `data-model.md` principle 5. It is listed in §3.7 of that file. The `CHECK` says which link each
  event type must have, so it is never an open "one of these".

### 3.1 Triggers (all on the new tables)

- **Append-only.** `serial_units`, `serial_events` and `sale_item_warranties` reject `UPDATE` and
  `DELETE`.
- **Uniqueness, on a new device** (an `AFTER INSERT` check on `serial_units` that aborts the
  transaction). Against `v_serial_current`, for each of its identifiers: a 15-digit value must not
  be a current identifier of **any** other device, in either slot (store-wide); any other value must
  not be a current identifier of another device of the **same product** (per product); the primary
  must not equal the secondary; and a value starting `PENDING-SERIAL-` is allowed only when it is
  exactly `PENDING-SERIAL-` followed by the device's own `serial_unit_id`.
- **Uniqueness, on a correction** (`BEFORE INSERT` on `serial_events` for `SERIAL_CORRECTED`). The
  **same rules**, against `v_serial_current`, ignoring the device being corrected: 15-digit values are
  unique store-wide, other values per product, primary differs from secondary, the second identifier
  follows §2.1.1, and any `PENDING-SERIAL-` prefix in the new values is **refused**. Both new values are
  given together, so Dual-SIM stays locked together.
- **Legal steps only** (`BEFORE INSERT` on `serial_events`). The device's current status must be one of
  the "from" statuses of the event type (§4). This is what stops one device being sold twice, or
  returned twice, even if a service has a bug.
- **A return belongs to its sale** (`RETURNED_*`). The device's latest `SOLD` event must be on the same
  sale line as the return line (`sale_return_items.sale_item_id`).

## 4. Events and status

A device's **status is never stored**. It comes from its latest event, ignoring `SERIAL_CORRECTED`.
The four statuses are `IN_STOCK`, `SOLD`, `FAULTY` and `WRITTEN_OFF`.

| Event                  | Link it must have                                | Status: from → to                     | Effect on core stock |
| ---------------------- | ------------------------------------------------ | ------------------------------------- | -------------------- |
| `RECEIVED`             | `goods_receipt_item_id`                          | (new device) → `IN_STOCK`             | +1, the receipt      |
| `ADJUSTED_IN`          | `stock_adjustment_item_id` (adds stock)          | (new device) or `FAULTY` → `IN_STOCK` | +1, the adjustment   |
| `SOLD`                 | `sale_item_id`                                   | `IN_STOCK` → `SOLD`                   | −1, the sale         |
| `SALE_VOIDED`          | `sale_item_id`                                   | `SOLD` → `IN_STOCK`                   | +1, the void         |
| `RETURNED_RESTOCK`     | `sale_return_item_id` (disposition `restock`)    | `SOLD` → `IN_STOCK`                   | +1, the return       |
| `RETURNED_FAULTY`      | `sale_return_item_id` (disposition `quarantine`) | `SOLD` → `FAULTY`                     | 0                    |
| `RETURNED_WRITTEN_OFF` | `sale_return_item_id` (disposition `write_off`)  | `SOLD` → `WRITTEN_OFF`                | 0                    |
| `ADJUSTED_OUT`         | `stock_adjustment_item_id` (removes stock)       | `IN_STOCK` → `WRITTEN_OFF`            | −1, the adjustment   |
| `FAULTY_WRITTEN_OFF`   | none; a reason is required                       | `FAULTY` → `WRITTEN_OFF`              | 0                    |
| `SERIAL_CORRECTED`     | none; a reason and the new values are required   | status does not change                | 0                    |

**Release 1.2.2 adds** two statuses, `WITH_SUPPLIER` and `REPLACED`, and these events. Neither new
status is sellable, and both keep the serial reserved for ever, like `WRITTEN_OFF`. _Built in
`M25-18`:_ migration `0025_warranty_claims_and_supplier_devices.sql` rebuilds `serial_events`
(SQLite cannot change its `CHECK` list of types), keeps every row and its id, and adds the two links
`supplier_credit_note_item_id` (the purchase return line) and `warranty_claim_id`. No service writes
these events in that task. _Since `M25-20`_ the replacement step writes the two `WARRANTY_*` events.
_Since `M15-20`_ a purchase return writes `RETURNED_TO_SUPPLIER` or `FAULTY_TO_SUPPLIER` for each
device (`SerialService.planSupplierReturn`), and reversing the note writes the matching reversal
(`reverseSupplierReturn`).

| Event                             | Link it must have                                  | Status: from → to                                          | Effect on core stock    |
| --------------------------------- | -------------------------------------------------- | ---------------------------------------------------------- | ----------------------- |
| `RETURNED_TO_SUPPLIER`            | `supplier_credit_note_item_id`                     | `IN_STOCK` → `WITH_SUPPLIER`                               | −1, the purchase return |
| `FAULTY_TO_SUPPLIER`              | `supplier_credit_note_item_id`                     | `FAULTY` → `WITH_SUPPLIER`                                 | 0 (see the note below)  |
| `SUPPLIER_RETURN_REVERSED`        | `supplier_credit_note_item_id` (same line)         | `WITH_SUPPLIER` (from `RETURNED_TO_SUPPLIER`) → `IN_STOCK` | +1, the reversal        |
| `FAULTY_SUPPLIER_RETURN_REVERSED` | `supplier_credit_note_item_id` (same line)         | `WITH_SUPPLIER` (from `FAULTY_TO_SUPPLIER`) → `FAULTY`     | 0                       |
| `WARRANTY_REPLACED_OUT`           | `warranty_claim_id`                                | `SOLD` → `REPLACED`                                        | 0                       |
| `WARRANTY_REPLACEMENT_IN`         | `warranty_claim_id` and the claim's `sale_item_id` | (new device) → `SOLD`                                      | 0                       |

A reversal has one type for each way out, so the status and the stock effect can be read from the
type alone. The rules (trigger `serial_events_rules`):

- A device goes back to the supplier only on the bill line it came in on (its `RECEIVED` event). A
  device with no `RECEIVED` event (opening stock, a stock adjustment) is refused (D6). A reversed note
  takes no more devices, and a line takes no more devices than its quantity.
- A reversal names the line the device went back on, and the note must already be reversed.
- **Faulty devices and stock (D5, built in `M15-20`, migration `0027_supplier_return_devices.sql`):**
  the purchase return's stock movement in `v_inventory_movements` is the line quantity **less 1000
  for each `FAULTY_TO_SUPPLIER` device on that line**, and the same amount is put back when the note
  is reversed. A line of faulty devices only moves no stock and leaves no movement row. A line with
  no device events (an item that does not track serial numbers) moves exactly its quantity, as it
  has since `0020`.
- `WARRANTY_REPLACED_OUT` is for the claim's own device, and `WARRANTY_REPLACEMENT_IN` comes after
  it, once per claim, and only while the claim is `SENT`. The new device carries the claim's sale
  line, so it is held under the customer's original invoice: it can have its own claim, and be
  returned or voided on that invoice, as a device sold on it can.
- While a device has an open claim (any status but `HANDED_BACK` or `CANCELLED`), it cannot be
  returned and its sale cannot be voided.
- `v_serial_warranty` lists the replacement under the original sale line, with the end date written
  on the claim (`warranty_ends_on`), and no longer lists the replaced device.

**Warranty claims** (`warranty_claims`, `warranty_claim_events`, also in `0025`). Opening a claim is
the `warranty_claims` row: the device, the sale line it is held under, the problem, and whether it
is out of warranty (then a reason is required, D2). Each later step is a `warranty_claim_events` row,
and the claim's status is its latest step, or `OPEN` (`v_warranty_claim_status`):

| From                               | Allowed steps                                                              |
| ---------------------------------- | -------------------------------------------------------------------------- |
| `OPEN`                             | `SENT` (names the service centre), `REJECTED`, `CANCELLED`                 |
| `SENT`                             | `REPAIRED`, `REPLACED` (names the new device and its end date), `REJECTED` |
| `REPAIRED`, `REPLACED`, `REJECTED` | `HANDED_BACK`                                                              |
| `HANDED_BACK`, `CANCELLED`         | none: the claim is finished                                                |

`REJECTED` and `CANCELLED` need a note. A device has at most one claim that is not finished. Claims
and their steps are append-only. Claim numbers are `WCL000001` onwards (`document_sequences`).

Every row's last column agrees with its status change. That is the reason stock and serials cannot
drift (§6). Other rules:

- `SOLD` carries the `reason` only when a placeholder was sold (§7). `SALE_VOIDED` carries the `SOLD`
  event's sale line.
- `RETURNED_RESTOCK` needs `return_condition` `sealed` or `opened`. `RETURNED_FAULTY` accepts any
  condition. See [`returns.md`](returns.md) §16.
- `ADJUSTED_IN` for a `FAULTY` device brings a repaired or cleared device back. It needs a real stock
  adjustment, so core stock goes up by one in step with the status.
- A device in `WRITTEN_OFF` stays in the history for ever, and its serial stays reserved, so it can't
  be received again by mistake.

## 5. Derived views

These are the only definitions of these facts. Sketches:

```sql
-- The identifiers a device has now: the latest correction, else the ones first entered.
CREATE VIEW v_serial_current AS
SELECT u.serial_unit_id, u.variant_id,
       CASE WHEN c.serial_event_id IS NULL THEN u.serial_primary   ELSE c.new_serial_primary   END AS serial_primary,
       CASE WHEN c.serial_event_id IS NULL THEN u.serial_secondary ELSE c.new_serial_secondary END AS serial_secondary
FROM serial_units u
LEFT JOIN serial_events c ON c.serial_event_id =
  (SELECT max(serial_event_id) FROM serial_events
   WHERE serial_unit_id = u.serial_unit_id AND event_type = 'SERIAL_CORRECTED');

-- One status per device: from the latest event that is not a correction.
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
       e.serial_event_id AS status_event_id, e.occurred_at AS status_at
FROM serial_events e
WHERE e.event_type <> 'SERIAL_CORRECTED'
  AND e.serial_event_id =
    (SELECT max(serial_event_id) FROM serial_events
     WHERE serial_unit_id = e.serial_unit_id AND event_type <> 'SERIAL_CORRECTED');

-- Sales that give an active warranty. A SOLD event that was later followed by SALE_VOIDED,
-- or by a return of the same device, is not shown. The end date is worked out in code (§2.2).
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

-- Must always be empty: every tracked variant where stock differs from the devices on the shelf.
CREATE VIEW v_serial_stock_parity AS
SELECT t.variant_id, t.on_hand_milli, 1000 * coalesce(n.in_stock, 0) AS serial_milli
FROM v_stock_on_hand t
JOIN product_variants v ON v.variant_id = t.variant_id
JOIN serial_settings ss ON ss.product_id = v.product_id AND ss.tracks_serials = 1
LEFT JOIN (SELECT u.variant_id, count(*) AS in_stock
           FROM serial_units u JOIN v_serial_status st USING (serial_unit_id)
           WHERE st.status = 'IN_STOCK' GROUP BY u.variant_id) n ON n.variant_id = t.variant_id
WHERE t.on_hand_milli <> 1000 * coalesce(n.in_stock, 0);
```

A voided sale or a returned device has no row in `v_serial_warranty`, so it never shows as an active
warranty. The lookup screen still shows the device's full history, with the reason it has no warranty.

## 6. Stock and serials

### 6.1 The rule

StorePro has **no stock column**. Stock is worked out from documents (`v_stock_on_hand`,
[`data-model.md`](data-model.md) §3.3). For every product that tracks serial numbers:

> `v_stock_on_hand.on_hand_milli` **=** `1000 ×` the number of its devices whose status is `IN_STOCK`.

- **Only sellable devices count.** `SOLD`, `FAULTY` and `WRITTEN_OFF` devices are not in stock.
- **A faulty returned device is not in stock.** It comes back with disposition `quarantine`, which
  already has no stock effect ([`returns.md`](returns.md) §1). The serial history gives it a real
  place: the first time StorePro can say which quarantined items exist (see `data-model.md` §10).
- `v_serial_stock_parity` shows any difference. `checkIntegrity` and the tests read it. It should
  always be empty.

### 6.2 How core flows must behave for a tracked product

Core code never reads the new tables. For a product that tracks serials, with the module on, the
**services** call the Electronics code (the module's own service) in the same transaction:

| Core flow                           | What it must do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Goods receipt (posting)             | One serial per unit. The count must equal the quantity. One `RECEIVED` per serial.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Opening stock and stock adjustments | Adding stock needs serials (`ADJUSTED_IN`). Removing stock names the serials (`ADJUSTED_OUT`). A count correction is one of these two.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Checkout                            | One serial per unit on the line. Each gets a `SOLD` event and the line gets its `sale_item_warranties` row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Void a sale                         | One `SALE_VOIDED` per sold device (§6.4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Return (with an invoice)            | Names the serials. One `RETURNED_*` per serial, matching the disposition. The count must equal each line's quantity ([`returns.md`](returns.md) §16).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Return **without** an invoice       | **Refused** for a tracked product. There is no sale line to match the device to.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Supplier return** (credit note)   | **Refused** for a tracked product in 1.2, with a clear message ("Devices go back to the supplier in a later release"). This keeps four statuses and matches the postponed scope. The reversal of a note is not affected. **From 1.2.2 (decided):** the return names its devices, each from the bill line it came in on. An `IN_STOCK` device lowers stock by one; a `FAULTY` device does **not**, because it was never counted back into stock (D5). A device that came in with no supplier bill (opening stock, a stock adjustment) is refused; the shop records a supplier credit note instead (D6). Reversing puts each device back to where it was. |
| Exchange                            | The return half and the sale half each follow their own row above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

_Built in `M25-10` and `M25-13`:_ a return on an invoice names its devices (`SerialService.planReturn`), each with a condition; a return without an invoice is refused for a tracked product (`TrackedGoodsGuard`). _Built in `M15-20`:_ a **supplier return** names its devices too (`SerialService.planSupplierReturn`): one for each unit, each from that bill line and in stock or faulty; a device with no supplier bill, or one that is sold, already with a supplier or written off, is refused, and nothing is saved. Reversing a note puts each device back in stock or back as faulty. A note made before the item tracked serial numbers names no devices and still cannot be reversed here (it would add stock with no serial numbers).

A request that breaks any of these is refused and nothing is saved. A store whose module is off is
not affected (§9).

### 6.3 Held bills

A held bill keeps the chosen serials in `held_bill_item_serials`. **Holding does not reserve a
device.** Two held bills could name the same serial, so the serial is **checked again**:

1. **When the bill is resumed.** A serial no longer `IN_STOCK` is marked "serial not available" on its
   line, and the cashier picks another.
2. **Inside the checkout transaction.** Checkout refuses the sale if any serial is not `IN_STOCK` at
   that moment, with the device's status in the message. The legal-steps trigger (§3.1) enforces the
   same rule, so a double sale cannot be saved.

### 6.4 Void

Voiding a sale writes one `SALE_VOIDED` event per `SOLD` device **in the same transaction** as the
void (`sale_voids`). Core stock goes up by the same count (`v_inventory_movements` already does that),
so stock and serials move together. A sale that has returns cannot be voided (existing rule,
[`returns.md`](returns.md) §3), so every device on a voidable sale is still `SOLD`. If one is not, the
void is refused and nothing is saved.

### 6.5 Correcting a serial

A mistyped serial is corrected with a `SERIAL_CORRECTED` event: the reason, and both new values. The
old values stay in the history. It needs `serial.edit` and is audited. Uniqueness is checked as in §3.1.
**Backfilling a placeholder** (§7) is the same event with the reason `backfill`.

_Built in `M25-09`_: `SerialService.correctSerial` (channel `serials:correct`). A typed note on a backfill is kept as `backfill: <note>`, so reports can find every backfill. The IMEI check digit is a warning that needs a confirmation, as when a device comes in. The screen for it is on the lookup screen (`M25-11`).

## 7. Devices with no serial: placeholders

A missing serial is **blocked by default**. `serial.override` allows it, with a **reason**.

- **Placeholders are made only when stock comes in** without a serial: a goods receipt, opening stock,
  or a count adjustment. StorePro makes one device per unit, with `serial_primary` set to
  `PENDING-SERIAL-<serial_unit_id>` and the usual event (`RECEIVED` or `ADJUSTED_IN`). It is `IN_STOCK`,
  so stock and serials still agree. The reason is kept on the event and in the audit entry.
- **A sale cannot make one.** Selling a device StorePro has no serial for would take one unit out of
  stock and put no unit in, so the two would differ by one. Instead, the sale **picks an existing
  placeholder** that is `IN_STOCK`. If there is none, the sale is refused.
- **Selling a placeholder** needs `serial.override` too (a cashier asks a manager, as for other
  approvals). The reason is kept on the `SOLD` event and the approver on `approved_by_user_id`.
- **Backfill.** When the real serial is known, a `SERIAL_CORRECTED` event with the reason `backfill`
  gives the device its real serial. It keeps its id, history and sale link.
- A report lists placeholders still `IN_STOCK` or `SOLD` so the shop can clear them (M19-16 and
  M19-18 will include them).

## 8. Opening stock and CSV import (M25-05)

**Switching tracking on.** `tracks_serials` can be set to 1 **only when the product's stock is zero**,
so the rule in §6.1 holds from the first moment (no devices, no stock). A product that already has stock
from Release 1.1 would be stuck, because its serials cannot be entered until tracking is on, and
tracking cannot be on until stock is zero. The **Enable serial tracking** flow solves this. It runs in
**one transaction**:

1. **Count out.** An ordinary stock adjustment (reason: moved to serial tracking) takes the product's
   current stock to zero. Tracking is still off, so no serials are asked for.
2. **Switch on.** `tracks_serials` is set to 1. The stock is zero, so the rule allows it.
3. **Count in.** A second stock adjustment (reason: opening stock) adds the units back, with one
   `ADJUSTED_IN` event per serial. A unit with no serial needs `serial.override` and a reason, and
   becomes a placeholder (§7).

If anything fails (a duplicate serial, a missing serial, a database error), **nothing is saved**:
stock is unchanged and tracking stays off. The stock history honestly shows the count out and the
count in. The screen shows the old stock and the number of serials entered. If they differ, it warns
that this is a count correction, and the number of serials entered becomes the new stock. A product
with **negative stock** cannot be switched on until its stock is corrected. A new product, or one with
zero stock, is switched on directly, with no adjustments.

**Switching tracking off** is refused while any device is `IN_STOCK` or `FAULTY`.

For a shop going live, the opening stock screen takes a pasted list or one scan at a time, and a
**CSV file**. The CSV follows the same rules as the product import in
[`data-import.md`](data-import.md): preview first, no silent row drops, one transaction, an error
report, and one audit entry.

- **Columns.** The product (SKU or barcode), `serial_primary`, and optionally `serial_secondary`.
- **Checks, before anything is saved.** Cleaning (§2.1.1); duplicates inside the file; duplicates
  against devices already in StorePro (the message names the existing device); the product exists and
  tracks serials; the Dual-SIM rules. A Luhn failure is a **warning**, not an error, and the preview
  counts them. Any error stops the whole file.
- **When the file is good.** One stock adjustment (reason: opening stock) and one `ADJUSTED_IN` per
  row are saved in **one transaction**, with the audit entry.
- A blank serial in the file is an error. Devices with no serial go through the placeholder path
  (§7), which needs `serial.override`.

## 9. Isolation: no change for stores without the module

- **The core never reads the new tables.** `v_inventory_movements`, `v_stock_on_hand` and every core
  table and trigger are untouched. A store with no tracked product has empty new tables.
- **Triggers are only on the new tables.** There is no trigger on a core table.
- **Rules are in services**, behind the module check (`modules.isEnabled('electronics')`). The IPC
  handlers declare `module: 'electronics'`, so they are refused with `MODULE_DISABLED` while it is off
  ([`modules.md`](modules.md) §4).
- **Screens.** The serial prompts in billing, receiving, adjustments and the product form appear only
  while the module is on. The **Stock → Serial numbers** screen is already in the manifest.
- **A test** checks that a store without the module sees no new screen and no new step in billing, and
  that its stock and invoice figures do not change after the migration.

### 9.1 Switching the module off and on

Administrators may switch Electronics **off** at any time, with a warning if tracked products still
have stock. Switching off deletes nothing ([`modules.md`](modules.md) §3). While it is off the serial
rules do not run, so core stock can change without serials: the tracked products behave like plain
ones. **When it is switched on again**, StorePro runs `v_serial_stock_parity` and shows every
difference, so the shop can fix them with adjustments (with serials) before selling by serial again.

## 10. Permissions and audit

New permissions (`R12-05`, migration `0021_electronics_permissions.sql`, listed in
[`permissions.md`](permissions.md)). Both go to administrators and managers only. A cashier asks a
manager to approve one request.

| Permission        | For                                                                     |
| ----------------- | ----------------------------------------------------------------------- |
| `serial.edit`     | Correct a serial number or backfill a placeholder, with a reason        |
| `serial.override` | Bring in or sell a device with no serial (a placeholder), with a reason |

`warranty.manage` is **not** added in 1.2. It waits with warranty claims (`M25-15`), so the Users
screen does not show a permission nothing uses.

**Release 1.2.2 (decided, D3):** `warranty.manage` is added for administrators and managers. Anyone
who can sell may **open** a claim, because the customer is at the counter. Sending a device to the
service centre, recording it repaired, replaced or rejected, handing it back, cancelling, and opening
a claim out of warranty need `warranty.manage`. Each step has its own `warranty.claim_*` audit entry.

**Built in `M25-19`** (`WarrantyClaimService`, channels `warranty:*`):

| Channel              | Needs                                                 | Does                                                                    |
| -------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------- |
| `warranty:open`      | `sale.create`; out of warranty also `warranty.manage` | Opens a claim on a sold device. A repeated request key returns it again |
| `warranty:send`      | `warranty.manage`                                     | OPEN to SENT, with the service centre's name                            |
| `warranty:repaired`  | `warranty.manage`                                     | SENT to REPAIRED                                                        |
| `warranty:replace`   | `warranty.manage`                                     | SENT to REPLACED, with the new device's serial (`M25-20`)               |
| `warranty:reject`    | `warranty.manage`                                     | OPEN or SENT to REJECTED, with a note saying why                        |
| `warranty:hand-back` | `warranty.manage`                                     | REPAIRED, REPLACED or REJECTED to HANDED_BACK                           |
| `warranty:cancel`    | `warranty.manage`                                     | OPEN to CANCELLED, with a note saying why                               |
| `warranty:get`       | `inventory.view`                                      | One claim with its steps                                                |
| `warranty:list`      | `inventory.view`                                      | Claims newest first, by status (or all unfinished) and by device        |

Every `warranty.manage` step takes a manager's approval, which is recorded on the step and in the
audit entry. The warranty has ended when the store's date today is after the end date worked out
from the sale (§2.2); a device sold with no warranty counts as out of warranty too, so the claim
needs a reason. The service checks each step and gives a plain message ("Claim WCL000001 is open, so
it can't be recorded as repaired now."); the triggers in §4 are the backstop. A claim never changes
stock or the device's status, except a replacement.

**Replacement (`M25-20`).** When the service centre gives a new device, `warranty:replace` takes its
serial or IMEI (checked like any new serial: not already in StorePro, the IMEI check digit warning
needs a confirmation) and, in one transaction, adds a new device of the **same product variant**,
`WARRANTY_REPLACED_OUT` on the old device (SOLD to REPLACED), `WARRANTY_REPLACEMENT_IN` on the new one
(held under the customer's original sale line), and the `REPLACED` step with the warranty end date.
The end date is the old device's (D4). A different date, or any date when the old device had no
warranty, needs a note saying why. Stock does not move.

After a replacement the new device stands in for the old one on that sale line:

- Lookup by either serial, by the invoice number or by the customer's phone shows both devices. The
  old one shows _Replaced under warranty claim WCL000001_; the new one shows the original invoice
  and the end date written on the claim. A later claim on the new device uses that date.
- A return on the original invoice takes the **new** device back; the old device is refused
  ("was replaced under a warranty claim"). A void puts the new device in stock and leaves the old
  one replaced. Either way stock still equals devices in stock.
- The warranty report lists the new device with the date on the claim.
- A reprinted invoice still shows the serial that was **sold**. It is a record of the sale.

**Screens (`M25-15`).** On **Stock → Serial numbers**:

- **Find a device**: each device card lists its warranty claims, as the claimed device or as the
  replacement ("This device replaced PHX-1001"). A sold device with no unfinished claim has an
  **Open warranty claim** button. The form asks for the problem; on a device out of warranty it also
  asks for a reason and then a manager's approval (D2).
- **Warranty claims**: every claim, newest first, with a **Show** filter (_Not finished_ by
  default, each status, or all), the device, the customer, the problem, the status (and _Out of
  warranty_), and **Days open** (to today, or to the step that finished it).
- A claim opens in a dialog with its steps and the buttons for the next ones: **Send to service
  centre** (asks the centre's name), **Record as repaired**, **Record a new device** (the new serial,
  a second IMEI, and a new end date only if the service centre gave one), **Reject claim** and
  **Cancel claim** (each asks why), and **Hand back to customer** (asks to confirm). A cashier is
  asked for a manager's approval for each of these.
- Everything works with the keyboard alone: Tab to a button, Enter to press it; each form starts in
  its first field and Enter saves it (`e2e/warranty-claims.spec.ts`).

**Claim slip (`M25-21`).** **Print claim slip** on the claim prints a slip for the customer: the
shop's name, address and phone number, the claim number and when it was opened, the invoice, the
customer, the device and its serial, the problem (and _Out of warranty_ with the reason), where the
claim stands, the service centre, and once replaced the new device and its warranty end date. It
ends with "Keep this slip. Bring it when you collect your device. Not a bill." and the shop's phone
number. It prints on the receipt printer (58 or 80 mm), or on A4 when the A4 printer is the shop's
only printer; when both are set up, **Print slip on A4** is there too, and A4 can be saved as a PDF.
Anyone who can look a claim up may print it (`inventory.view`; channels `warranty:print-slip` and
`warranty:print-slip-a4`). Printing never changes the claim; each copy is audited as
`warranty.claim_slip_printed` with its format. The builder is `src/shared/warrantyClaimSlip.ts`.

**Open claims on the warranty report (`M19-20`).** **Reports → Warranty** also lists every claim not
yet handed back or cancelled, oldest first: the claim and where it stands, how many days it has been
open (on the store's calendar, from the day it was opened), the device, the customer, the problem
and the service centre. Above it are counts by age (0–7, 8–30, 31–60 and over 60 days); below it,
**Open claims by product**, most claims first with the oldest for each, and how many are out of
warranty. **Export CSV** saves the list as `open-warranty-claims_<date>.csv`. It needs
`report.view` and the module (channel `reports:open-claims`; export `{ report: 'open-claims' }`).

**Audit.** Each business event keeps one entry that lists its serials (first 15, with the count), as
receipts, sales and returns do. New entries: `serial.corrected`, `serial.placeholder_created`,
`serial.override_used`, `serial.written_off`, and `serial.imei_warning_confirmed`. Release 1.2.2
adds `warranty.claim_opened`, `warranty.claim_sent`, `warranty.claim_repaired`,
`warranty.claim_replaced` (`M25-20`: old and new serial, the end date, and the old date when it
changed), `warranty.claim_rejected`, `warranty.claim_handed_back`, `warranty.claim_cancelled` and
`warranty.claim_slip_printed` (`M25-21`: the format), each about
the claim (shown by its number). See [`audit-log.md`](audit-log.md).

## 11. Not in Release 1.2

- Warranty claims and replacements (`M25-15`), and the open-claims report. _Built in 1.2.2 (§10)._
- Paid extended warranty, and a separate manufacturer warranty. _Still out in 1.2.2._
- Returning devices to the supplier, and supplier credit notes for them (§6.2). _Built in 1.2.2 (`M15-20`); the screens are `M15-21`._
- Repair job cards, spare parts, hire-purchase, trade-in, and manufacturer registration.

Also out of 1.2.2: swapping a faulty phone from the shop's own shelf as part of a claim (use an
exchange), and GST on supplier returns (it waits for the GST practitioner).

## 12. Tests this design needs

- **Parity.** After receive, sell, void, return (all three dispositions), exchange, adjust and CSV
  import, `v_serial_stock_parity` is empty.
- **Uniqueness.** A 15-digit IMEI is refused store-wide, in either slot; another serial is refused per
  product and allowed on another product; a correction follows the same rules; the `PENDING-SERIAL-`
  prefix is refused by hand and by correction.
- **Legal steps.** A device cannot be sold twice, returned twice, or returned on another invoice. A
  held-bill serial sold meanwhile is refused at resume and at checkout.
- **Void.** A void puts every device back `IN_STOCK`, and `v_serial_warranty` no longer lists the sale.
- **Atomic saves**, with an injected failure, for a receipt, a sale, a void, a return and a CSV import.
- **Guards.** A return without an invoice is refused for a tracked product. A supplier return must name its devices (`supplierReturnDevices.test.ts`).
- **Isolation.** A store without the module sees no change (§9).
- **Warranty dates**, including month-end clamping, and an old sale keeps its months after the product
  changes.
- **Warranty claims (`M25-22`, `src/main/electronics/warrantyClaimsPhase.test.ts`).** Stock and the
  devices' statuses stay the same down every path a claim can take (repaired, rejected before or after
  sending, cancelled, out of warranty); a replacement moves no stock, and stock still equals the
  devices in stock after a second claim on the new device, its own replacement, a return and a void;
  every refused step (wrong status, missing note or service centre, a serial already in StorePro, a
  cashier without approval, an audit write that fails) leaves every table as it was; all four roles
  get what D3 says on every warranty channel, including the slips and the open-claims report; and
  each step leaves one audit entry about its claim.

## 13. Where things will be

| What                                    | Where (planned)                                                       |
| --------------------------------------- | --------------------------------------------------------------------- |
| Cleaning, Luhn check, warranty end date | `src/shared/serials.ts` (pure functions)                              |
| Rules                                   | `src/main/electronics/serialService.ts`; SQL in `serialRepository.ts` |
| Migration                               | `src/main/db/migrations/0022_electronics_serials.sql`                 |
| Screens                                 | `src/renderer/src/electronics/`                                       |
| Tasks                                   | [`planning/RELEASE_1_2_TASKS.md`](planning/RELEASE_1_2_TASKS.md)      |
