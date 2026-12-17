# Changelog

## Unreleased

### Added (inventory gaps, Phase 1; plan: `plans/inventory-gaps.md`)

- **Stock detail report.** A new **Stock detail** tab on Reports shows opening stock, stock in, stock out and closing stock of every item
  for the dates chosen. Choose a past **To** date to see the stock at the end of that day. The closing value uses today's cost price.
  Search, category, "Only items that moved", and CSV, Excel and PDF export.
- **Stock totals by category.** The Stock tab and its export now also show items, low and out-of-stock counts and value for each category.
- **Items by customer and by supplier.** A new **Items by party** tab shows what each customer bought, less returns, or what was bought from
  each supplier, item by item. CSV, Excel and PDF export.
- **Low-stock warning on the bill.** A bill line shows "Low: 5 left" when the sale would leave the item at or below its
  low-stock level. It does not stop the sale.

### Added (inventory Phase 2, Part A; plan: `plans/inventory-phase-2.md`)

- **Location of an item.** Each pack size has a **Location** box, for example "Rack A3". It shows under the item in Inventory and on the
  count sheet, which can be sorted by location so the shop can be counted in walking order.
- **Your own fields on products.** **Products → Fields** lets a shop add up to 6 details of its own, such as Brand or Colour. They are on the
  product form and work in every item search, including the bill screen. A field can be renamed or switched off; switching it off
  hides its values and keeps them.
- **CSV import** takes a `location` column and a column for each of the shop's own fields. Files without them work as before.
- The database moves to version 37 (migrations 0036 and 0037). A backup is made first, as with every upgrade. An older StorePro version
  cannot open it afterwards.

### Added (inventory Phase 2, Part B)

- **Bulk update.** **Products → Bulk update** changes the selling price, MRP, cost price, low-stock level, location and category of many items
  on one page, up to 500 at a time. Changed cells are marked and show the old value. Everything is saved or nothing is, and a wrong item says
  what is wrong. Each changed item has its own audit entry, marked "(bulk change)". There is no undo.
- **Archive or restore many items.** Tick items on the Products page and archive or restore them together. The question before it says how many
  still have stock.
- **Items not sold in 90 days.** **Show: Not sold in 90 days** on the Products page, with the date each item was last sold. New items are left
  out until they are 90 days old, and voided bills do not count.

### Added (inventory Phase 3, Part A)

- **Buy in boxes, sell in pieces.** **Products → a product → Link** joins a larger pack size to a smaller one, such as 1 Box = 12 pcs. Both keep
  their own barcode and price and use one stock, kept in pieces. Receiving 5 boxes adds 60 pieces; a bill with a box and loose pieces is checked as
  a total. Stock the box already has is turned into pieces, with an entry in the stock history.
- The number in a box can be changed later. Bills and purchases already made keep the number they were made with.
- Cost prices of linked packs follow each other: a box bought at ₹1,200 makes the piece ₹100.
- Billing, item search and purchases show the stock of a box as boxes and pieces, such as "6 box + 7 pcs".
- The database moves to version 38 (migration 0038). A backup is made first. An older StorePro version cannot open it afterwards.

### Added (inventory Phase 3, Part B)

- **Purchases** show how many pieces the boxes on a line are ("= 60 pcs"), on orders, receipts and returns to a supplier.
- **Inventory** has one row for a linked family, with the stock also in boxes and "Also sold as Box (12 pcs)". Searching or scanning the box finds
  it, also on the count sheet and when adjusting stock. The stock history says which pack moved, such as "-12 pcs, 1 box".
- The low-stock level of a linked family is set on the smaller pack.
- **Not sold in 90 days** counts a piece as sold when its box was sold. Stock reports count shared stock once.

### Added (inventory Phase 2, Part C)

- **Label printer.** **Settings → Label printer** chooses the printer for labels, the usual size and what is printed on them. Before, labels went to
  the receipt printer; they still do until a label printer is chosen. If neither is chosen, StorePro now says so instead of reporting the label as
  printed.
- **Label sizes.** Rolls of 50 × 30, 50 × 25, 38 × 25 and 100 × 50 mm, and A4 sheets of 24 and 65 labels. A part-used sheet can start at any label.
- **What is on the label.** Shop name, price, MRP, SKU, packed date and location can each be switched on or off.
- **Labels from a purchase.** **Print labels** on a posted goods receipt offers one label for each piece received, and one for each loose item. The
  numbers can be changed. Up to 500 labels in one go.
- Labels work in every shop, not only with the Grocery module.

### Fixed (GST figures; plan: `plans/gst-fixes.md`)

- **GST workbook, B2C sheet: returns are now taken off.** Before, two ₹100 sales with one returned still showed ₹200. The sheet can go below
  zero in a month with more returns than sales. **If you copied B2C figures from an earlier file, check them against this one.**
- **GST workbook, Credit notes sheet** shows the place of supply and where each note is reported. A note with two tax rates shows its whole
  value on both rows, as invoices do.
- **GST workbook, Documents issued** has one row for each invoice number series and financial year, not one mixed row.
- **Invoice numbers stay within the 16 characters GST allows.** A series that would be longer is refused: with "Restart each year" the
  prefix can have up to 4 characters. A longer series you already use keeps working and shows a warning in Settings.
- **A supplier's GSTIN is checked when you save it.** A supplier saved earlier with a wrong GSTIN gives no tax credit; the GST report
  names the supplier so you can correct it.

### Security (plan: `plans/books-and-recovery.md`)

- **The recovery code that worked in every shop is removed.** It could reset any administrator's password on the shop's computer.
  **Update every shop to this version.** A shop's own recovery key works as before, once.
- **A one-time help code for a shop that lost its recovery key.** **Forgot your password? → I don't have my recovery key** shows a request
  code. Deep Web Studio checks who is asking and sends back a help code. It works once, for 24 hours, on that computer and for that
  administrator only, and needs no internet. Each use is in the audit log.

### Changed (supplier bills with GST, Part B; plan: `plans/books-and-recovery.md`)

- **A supplier bill now includes GST.** One item at ₹100 with 18% GST is a bill of ₹118 in Receive goods, the supplier's account, statement,
  payments, money owed and the Purchases report. Before, it was ₹100, so paying the real bill left ₹18 as an advance.
- **Round-off on a supplier bill**, up to ₹10 either way, so the total matches the supplier's paper bill.
- **Bills received before this update keep their old total** and show "GST not included". What you owe does not change with the update.
- **Goods sent back to a supplier give back their GST too**, when the bill included it.
- **Purchases report** shows Before GST, GST and Total. **If you use its CSV or Excel file elsewhere, note the new columns.**
- Cost price, stock value and profit stay before GST. A shop without a GSTIN sees no change.

### Fixed (GST reports of old periods, Part B)

- **An old GST report no longer changes when a customer, supplier or product is edited later.** Before, giving a customer a GSTIN moved
  their old bills from B2C to B2B. One exception: a supplier's GSTIN that was blank or wrong is used once it is corrected, and the notes
  name the receipt. Bills made before StorePro kept the customer's details still show the details of today; the notes count them.

### Fixed (correct books, Part A; plan: `plans/books-and-recovery.md`)

- **Day Book: a cash refund without an invoice now counts as money out.** Before, it was missing, so money out was too low.
- **A sale order's customer can't be changed while the order has an advance.** Before, the advance showed on one customer's order while the
  money belonged to another. Reverse the advance first.
- **A quotation, sale order or delivery challan whose invoice was cancelled can be edited and invoiced again.** Before, saving it failed.
  An item that was on the cancelled invoice stays on the document; its quantity can be changed.

### Fixed

- **Long pages can be printed and saved.** A page with a few hundred labels, or a very long A4 document, was too large for the print window.
- **Counting and adjusting stock in a shop with more than 200 items.** The count sheet and the item list in Adjust stock held only the first
  200 items and did not say so. The count sheet now has every item, 100 on a page; counts already typed are kept when the page or the search
  changes, and up to 5,000 items are saved in one count. Adjust stock has a search box for the item.
- **A count or adjustment with many changed items could not be saved**, because its audit entry became too long. The entry now lists the first
  15 items and the number of the others. The adjustment itself keeps every line.
- Pressing Enter in the search box of these two windows, as a barcode scanner does, no longer saves the count or the adjustment.

### Changed

- **New app icon**: the basket S on a brighter blue, with clear corners instead of white ones.
- Barcodes on labels use fewer bars for numbers, so a 13-digit barcode is easier to scan on a small label.
- **Reports has a list of reports on the left**, under the headings Sales, Stock and purchases, Accounts, Money owed and Devices, in place of
  the rows of buttons. In a narrow window, or with large text, it becomes a Report dropdown. Links to a report still work.
- The quantity box on a bill line keeps a readable width in a small window.
- A bill made from a delivery challan no longer warns that stock is short for goods that already left with the challan.

## 1.3.0

Release 1.3.0 adds sales documents (quotations, sale orders, delivery challans), inter-state sales with
IGST, sharing by WhatsApp and email, a UPI QR code, many bill extras, and new reports. The plan is
`docs/planning/VYAPAR_SALES_GAP_PLAN.md`. The IGST and GST rules need a GST practitioner to confirm
section 3 of `docs/planning/GST_PHASE_C_PLAN.md` before shops rely on them.

### Added (Phase F, reports)

- **Excel and PDF for every report** (`M19-26`). Next to **Export CSV**, every report tab now has **Export Excel** and **Export PDF**. All
  three are made from the same table, so they always show the same figures. In the Excel file, money and percentages are real numbers; the
  PDF is an A4 page with the shop name, report name and period, and long tables continue on the next page with the heading repeated. The GST
  workbook is separate and unchanged.
- **Day book** (`M19-21`). A new **Day book** tab on Reports lists every bill, customer return refund, repayment (advances included), supplier
  payment and expense of the dates chosen, in time order, with money in and money out and totals. A bill's money in is what was paid, not what
  was put on the customer's account. Voided bills, reversed repayments and payments, and voided expenses are left out. CSV available.
- **Profit and loss** (`M19-24`). The Profit tab starts with a **Profit and loss** card: sales before tax, cost of goods, gross profit, each
  expense category of the period, and net profit (gross profit less expenses; a loss shows in red). Voided expenses are left out. Sales with no
  cost price are not in the profit. There is no "other income" entry in the program yet, so none is included. CSV available.
- **Discount report** (`M19-25`). A new **Discounts** tab on Reports shows how much was given off in the period, by customer and by item,
  with the percentage of sales before discount. It adds up line discounts and each bill discount's share. Voided bills are left out. The
  CSV has every customer and item.
- **Profit by bill** (`M19-23`). The profit report has a **By bill** table with sales, cost and profit of each bill, least profit first, so a
  bill sold at a loss is easy to find. A return counts against its own bill. The CSV has every bill.

### Added (Phase E, form extras)

- **Several invoice number series** (`M13-07`). **Settings → Invoice number series** lists the standard series (your invoice prefix) and lets
  you add others, such as EXP or B2B. When another series exists, the bill screen has a **Number series** choice. Any series, the standard
  one included, can start again at 1 each financial year (1 April): its numbers then carry the year, for example EXP26-27-000001. A
  prefix cannot change once a bill has it, and a series is switched off, never deleted. Only invoices have series for now; quotations,
  orders and challans keep their one number each.
- **Payment terms per customer and a due date on credit bills** (`M11-17`). The customer form has **Payment terms (days)**. A credit bill of
  that customer keeps the terms, shows **Due date** on the A4 invoice and in the customer's account, and is overdue the day after the due
  date. Changing the terms later does not move bills already made. A customer with no terms is treated as before: the store's overdue
  days apply.
- **A note on one line of a bill** (`M11-15`). The edit box of an item on the bill has a **Note on the invoice** field (up to 200 letters).
  The note is kept on the sale and printed under the item, on the A4 invoice and on the thermal receipt.
- **Last five prices to this customer** (`M11-20`). In the edit box of an item on the bill, a customer's last five prices for that item are
  listed with the invoice number and quantity. Clicking one fills the price box. Voided bills are left out.
- **Own heading on each kind of A4 page** (`M13-08`). In the same Settings card as the terms, the shop can write the heading for invoices,
  quotations, sale orders and delivery challans (for example "Bill of Supply"). Empty: the standard heading. Credit notes are unchanged.
- **Profit on a bill** (`M11-22`). A past invoice shows sales before tax, the cost of the goods and the profit, to people who may see
  profit (`report.profit`). The cost is the one recorded when the bill was made. Items with no cost price are left out and counted.
- **Copy an invoice into a new bill** (`M11-21`). **Copy to new bill** on a past invoice opens the bill screen with the same customer and the
  same items and quantities, at today's prices. Discounts and payments are not copied; an item that can no longer be sold is named and left out.
- **Buyer's order number, order date and up to four details on a bill** (`M11-18`, `M11-19`). On the bill screen, **Add order number or
  other details** opens boxes for the buyer's order number and date and up to four details with names the cashier types (for example
  "Vehicle no."). They are kept on the sale and printed beside the invoice number on the A4 invoice. The detail names are typed on each
  bill; the shop cannot yet set them up once in Settings.

### Added (Phase D, sharing)

- **Billing address and delivery address on the bill screen.** Once a customer is chosen, the bill screen shows the customer's billing
  address and delivery address side by side (delivery says "Same as the billing address" when none is saved). A different delivery
  address can still be typed for one bill. In the customer form, "Address" is now called "Billing address".
- **Save invoice as PDF always available.** The Save as PDF button on the finished-sale screen and on a past invoice now shows even when
  A4 printing is switched off in Settings, because a PDF needs no printer.
- **No DUPLICATE word on a reprinted bill.** A reprinted invoice (thermal receipt and A4 page) now looks like the original. A voided
  invoice still says VOIDED. Credit notes and the manager approval for a reprint are unchanged; the reprint is still recorded in the audit log.
- **UPI QR code on the A4 invoice and the thermal receipt** (`A4-19`). With a UPI id set in the same card, an invoice with
  money still due (a credit sale) shows a QR code that pays that amount. On a thermal printer in ESC/POS mode the printer
  draws the QR code itself; in driver mode it is a picture. Not yet tested on a real receipt printer.
- **Terms and signature on A4 pages** (`A4-20`). **Settings → Receipt printer → Terms and signature on A4 pages** holds
  separate terms for invoices, quotations, sale orders and delivery challans, the title printed under the signature line
  (for example Manager) and a signature picture (PNG or JPEG, under 150 KB). Nothing set: the page prints as before.
- **Send documents by WhatsApp or email** (`M33-01` to `M33-03`; see `docs/sharing.md`). **Send to customer** on an invoice, a
  quotation, a sale order or a delivery challan, and **Remind** on a customer who owes money, fill in a message and open
  WhatsApp or the mail program with the customer's number or address. The PDF is saved first and attached by hand. No
  online service is used. **Settings → Messages sent with documents** holds the message for each kind of document.

### Added (Phase C, sales documents)

- **Quotations** (`M31-01`, `M31-02`, `M31-09`). **Sell → Quotations** lists quotations and makes, changes and
  cancels them. A quotation prices the goods the way a bill does (CGST and SGST, or IGST for a buyer in another
  state), can be for someone who is not a customer yet, and has an optional valid-until date. It does not move
  stock or money. New permissions: `quote.manage` (administrators, managers and cashiers), `order.manage` and
  `challan.manage` (administrators and managers). Printing a quotation on A4 is still to do.
- **Sale orders and delivery challans** (`M31-03` to `M31-05`, `M31-08`; see `docs/sales-documents.md`). **Sell → Sale
  orders** and **Delivery challans** work like quotations, with a customer required. An open order reserves stock;
  a delivery challan takes its goods out of stock when it is made (migration `0030`) and puts them back if it is
  cancelled. **Make invoice** opens Billing with what is still to be invoiced, at the document's price; part of it
  can be invoiced and the rest stays open. An invoice made from a challan does not take the goods out again.
  Voiding the invoice reopens the document.
- **Reserved stock on Inventory** (`M31-03`). Under the stock quantity, **Stock → Inventory** shows what open sale orders have
  promised, and warns when it is more than is in stock.
- **Links between documents and invoices** (`M31-07`). A document that is part or fully invoiced opens read-only with the
  invoices it is on; an invoice shows which documents it was made from.
- **Report: orders and challans** (`M19-22`). **Reports → Orders and challans** lists the open and part-invoiced sale orders
  and delivery challans with how late each is, and what is still to invoice item by item against stock, with CSV export.
- **One invoice from several documents** (`M31-06`). On the Sale orders and Delivery challans pages, **One invoice from
  several** takes a customer's open orders and challans onto one bill. The same item of several documents is one line;
  Billing warns about different prices, states or delivery addresses.
- **Advance on a sale order** (`M31-03`). **Take an advance** records money paid before the goods go; it is kept on the
  customer's account and shown on the order. The invoice spends it by taking **On account** as the payment, even for a
  customer who may not buy on credit. Reversing the repayment takes it off the order. Migration `0031`.
- **A4 print and PDF of quotations, sale orders and challans.** **Print or save as PDF** in each list shows the page and
  prints it on the A4 printer or saves a PDF. A challan has a Received by box; a cancelled document says CANCELLED.

### Added (GST phase C)

- **IGST for sales to another state** (steps 1 and 2 of `docs/planning/GST_PHASE_C_PLAN.md`). A store that
  charges GST now charges **IGST** at the full rate, in place of CGST and SGST, on a sale to a customer whose
  GSTIN is in another state, and keeps the state on the sale (migration `0028`). The cashier's choice
  ("the buyer collects here" or "delivered to another state") is in the checkout request; the till screen for
  it comes in step 4. The bill total does not change when prices include tax. Returns and exchanges follow the
  sale. A customer now has an optional **State**, which a GSTIN fills in, and a GST store checks a
  customer's GSTIN (including its last character) when the customer is saved. On the billing screen, a
  line under the customer says which tax the bill carries and lets the cashier change it with one button.
  The A4 invoice and credit note now print the place of supply kept on the sale (the store's own state, or the
  buyer's state for IGST), so the printed state always agrees with the tax. Before, a buyer's GSTIN alone
  chose it. **Do not release this before a GST practitioner has confirmed the rule** (plan section 3).
- **Delivery address** (Phase B). A customer can have a delivery address; the billing screen can set another for one
  bill. The sale keeps it with the buyer's other details and the A4 invoice prints it under **Ship to** when it differs
  from the billing address.

## 1.2.2

Release 1.2.2 adds warranty claims, sending devices back to the supplier, and A4 bills for every
store. The plan and its decisions (D1 to D9) are in `docs/planning/RELEASE_1_2_2_TASKS.md`, and the
acceptance list is `docs/planning/ACCEPTANCE_1_2_2.md`. Everything is built. Three things need a person
before release: a real A4 printer test (`A4-13`), the GST practitioner's review (`A4-01`) and a pilot shop
(`PILOT-03`).

### Added

- **Devices go back to the supplier** (`M15-20`, `M15-21`, `M15-22`). A purchase return of an item
  that tracks serial numbers now names its devices, one for each unit, each from the bill line it came in on.
  A device that is in stock lowers stock by one; a **faulty** device goes back without lowering stock again,
  because it was never counted back in (migration `0027` changes the stock view for this). A device with no
  supplier bill, or one that is sold, already with a supplier or written off, is refused and nothing is saved.
  Reversing the note puts each device back in stock or back as faulty. The audit entry and the device history
  name each device. Items that do not track serial numbers go back by quantity exactly as before. On the screens, **Send goods
  back** shows a tick list of serial numbers (faulty ones marked) for a tracked item, the return's **Details**
  list its devices, and **Devices in stock** has a new **With supplier** filter.
- **A4 invoices for every store** (`A4-18`). The **Invoice printer (A4)** card in Settings is now shown to every
  store, not only electronics stores. Once a store switches A4 on, it can print the A4 invoice, credit note,
  customer statement and repayment receipt, and supplier statement and voucher, with or without the
  Electronics module; a grocery bill simply has no device lines. A store that does not switch A4 on sees
  nothing new, and a store with Electronics works as before. When A4 is off, the A4 channels refuse with
  "A4 invoices are switched off. Turn them on in Settings, under Invoice printer (A4)." Real printers still
  need the print test (`A4-13`) before this is offered to shops.
- **Billing counter: search bar, scan window and bill preview.** The scan box is replaced by an
  always-visible **Find items** bar: type a name, SKU or barcode and the matches appear under it with an
  **Add** button; **Enter** adds an exact barcode, SKU or serial number at once (so a scanner typing in the
  bar still works), otherwise the best match. **F4** puts the cursor in the bar. The old scan field is
  now in a **Scan barcode** window (button or **F3**) with the same field and **Add item** button; it
  stays open for several scans and **Done** closes it. A **Bill preview** under the payment buttons shows
  the bill as it will print: the shop's details, each item with quantity, price and total, the tax lines and
  the total payable. The earlier F4 "Find product" window is still used in Returns and Exchange.
- **Staged rollout and update go-live** (phase 6 of `docs/planning/AUTO_UPDATE_PLAN.md`).
  `npm run release -- --rollout 10` offers a release to about 10% of shops first; the rest keep the
  earlier version. Raise it with **Set rollout** in the licence server's `/admin`. Each shop has a fixed
  place from 0 to 99, and only that number is sent. "Nothing offered to this shop yet" is now a
  normal answer, not an error. The release command reminds you while the Windows signature check is
  off, and a test stops that setting from being changed half way. `docs/releasing.md` has the go-live
  checklist, and `docs/windows-signing.md` the steps to turn the signature check on.
- **Update rehearsal and Windows test guide** (phase 5 of `docs/planning/AUTO_UPDATE_PLAN.md`).
  `npm run update:rehearse` runs the real licence server, signed releases and the real downloader on
  this computer and checks the normal update and the failures (damaged installer, cut connection, list
  changed after signing, wrong key, required update, rollback). `docs/testing-updates.md` lists what
  only a Windows computer can check (running the installer, the differential download). A dry run
  of `npm run release` now works on uncommitted changes.
- **One command to release** (phase 2 of in-app updates). `npm run release -- --notes "..."` checks the
  code is committed, runs the tests, builds the installer, signs `latest.yml` with our own update key,
  uploads to the licence server and makes the version live. `npm run update-keys` makes the key.
  `electron-builder.yml` now writes `latest.yml` and the blockmap and puts the feed address inside the
  app. Steps are in `docs/releasing.md`. The app does not use the feed yet.
- **Update feed on the licence server** (phase 1 of in-app updates, `docs/planning/AUTO_UPDATE_PLAN.md`).
  Developers upload a release in `/admin` (App updates); the server checks it and serves
  `/updates/stable/latest.yml`, the installer and its blockmap with partial downloads. A bad release
  can be paused or rolled back. The app does not use the feed yet.
- **Updates inside StorePro** (phase 3 of `docs/planning/AUTO_UPDATE_PLAN.md`). Settings, Updates now
  checks, downloads and installs a new version in the app. An administrator presses **Download
  update**, then **Restart and install**; StorePro makes a safety copy of the data first, closes the
  data cleanly, runs the installer and opens again. It also checks quietly after start and every 6
  hours. An update never installs by itself when StorePro closes, so the safety copy is never skipped. Every update list must carry our signature (`latest.yml.sig`) or it is never used, and the
  installer must match its SHA-512 checksum. It sends nothing about the shop. Updates stay off until
  the public key is set in `src/main/updates/updateConfig.ts` (see `docs/releasing.md`), and work in
  the installed Windows app only. A thin bar at the top tells everyone when a version is ready to download or install, and
  "Later" hides it for the session. An update can be made required (`npm run release -- --minimum 1.2.5`):
  older shops then see "StorePro needs to be updated" instead of their pages, with the same download
  and install buttons (phase 4).
- Installer signing (`M01-09`): `scripts/sign-windows.cjs` signs StorePro.exe, the uninstaller and the
  installer with SSL.com eSigner (cloud, works from a Mac) or a Windows certificate, and leaves a test
  build unsigned with a warning. Steps are in `docs/windows-signing.md`. A certificate is still needed.
- A 15-day free trial and a licence (Release 1.3). A new shop starts its trial on the first screen
  by typing its shop name, phone and email (the internet is needed once). The trial gives both the
  retail and the Electronics features and is counted on the computer, so billing works without the
  internet. A bar shows the days left. After 15 days StorePro shows "Your 15-day trial has ended.
  Please contact Deep Web Studio on 8883666063." and refuses every request until a licence or an
  activation code is entered. A developer run (not packaged) is never locked.
- A licence server (`licence-server/`, Node only, no packages): gives one trial for each phone number,
  email and computer, signs the licence (Ed25519) that StorePro checks, and has an admin page to extend
  a trial, switch a shop to paid, block it, or make an activation code by hand. It also serves a
  download page. See `licence-server/README.md`.
- The bill is centred and unbroken on 58 mm and 80 mm paper: it is exactly 32 or 48 characters wide,
  never wraps, and has no page margin, so dashed lines no longer break. The shop logo can be printed
  above the store name on the bill; it is set in **Settings → Receipt printer** and works for every
  store, not only Electronics.
- A recovery code from the developer: an administrator with no recovery key, or who lost it, can type
  this code instead of a key on **Forgot your password?**. It can be used again, is not shown in the
  program, and each use is audited as `user.password_recovered` with `method: developer_code`.
- The database for warranty claims and for devices that go back to the supplier (`M25-18`, migration
  25, `0025_warranty_claims_and_supplier_devices.sql`). The device history table `serial_events` is
  rebuilt with every row and id kept, and gains six event types and two statuses: **Sent back to the
  supplier** (`WITH_SUPPLIER`) and **Replaced under warranty** (`REPLACED`). New tables
  `warranty_claims` and `warranty_claim_events`, with the claim's status worked out by
  `v_warranty_claim_status`. Claim numbers are `WCL000001` onwards. A device with an open claim can't
  be returned or have its sale voided. The rules are in `docs/electronics.md` §4.
- The permission `warranty.manage` for administrators and managers (decision D3).
- Warranty claims in the main process (`M25-19`): open a claim on a sold device, send it to the
  service centre, record it repaired or rejected, hand it back, or cancel it. Anyone who can sell
  opens a claim; every later step, and a claim on a device whose warranty has ended (which needs a
  reason), needs `warranty.manage` or a manager's approval. Each step has its own audit entry
  (`warranty.claim_*`). A claim never changes stock or the device. Channels `warranty:open`,
  `warranty:send`, `warranty:repaired`, `warranty:reject`, `warranty:hand-back`, `warranty:cancel`,
  `warranty:get` and `warranty:list`. No screen uses them yet (`M25-15`).
- The replacement step of a warranty claim (`M25-20`, channel `warranty:replace`): when the service
  centre gives a new device, its serial is recorded on the claim, the old device becomes **Replaced
  under warranty**, and the new one is held under the customer's original sale. The warranty keeps
  the old end date unless the service centre gave a new one, which needs a note (D4). Stock does
  not move (D1). Lookup by either serial shows the whole story; a return or void on the original
  invoice takes the new device; the warranty report uses the date on the claim.
- The warranty claim screens (`M25-15`). **Stock → Serial numbers** has two tabs. On **Find a
  device**, a sold device's card has **Open warranty claim** and lists its claims. **Warranty
  claims** lists every claim with a status filter and how many days each has been open. A claim
  opens with its steps and buttons for the next one: send to the service centre, repaired, a new
  device, reject, cancel, hand back. A cashier needs a manager's approval for these. All of it works
  with the keyboard alone.
- The warranty claim slip (`M25-21`): **Print claim slip** on a claim prints the claim number, the
  device, the problem, where the claim stands and the shop's phone number for the customer, on the
  receipt printer or on A4 (or as a PDF). Each copy is in the audit log.
- Open warranty claims on the warranty report (`M19-20`): every claim not yet handed back or
  cancelled, oldest first, with how long each has been open, counts by age (0–7, 8–30, 31–60 and
  over 60 days) and by product, and **Export CSV**.
- Phase tests for warranty claims (`M25-22`): stock never moves on a claim, stock equals the devices
  in stock after replacements, returns and voids, a refused step saves nothing, the four roles on
  every warranty channel, and one audit entry per step.

### Not yet

- A faulty device sent back to the supplier must not lower stock again (D5). The purchase return
  still takes its whole quantity out of stock, so no service writes that event until `M15-20`.

## 1.2.1 (2026-12-09, waiting for the pilot print test)

Release 1.2.1 adds A4 bills for electronics stores. The plan is in
`docs/planning/A4_INVOICE_PLAN.md`. The pages have been checked on screen and as PDF, but not yet on
real printers (`A4-13`), and a GST practitioner has not yet reviewed the wording (`A4-01`).

### Added

- The invoice printer setting (`A4-02`): while Electronics is on, **Manage → Settings → Invoice
  printer (A4)** lets an administrator choose a separate printer for A4 paper, switch A4 invoices
  on, say that it is the shop's only printer (every bill then prints on A4 and the thermal receipt
  is off), and print a test page that shows the page margins and a 10 cm ruler. A shop cannot
  switch A4 on without choosing a printer. The receipt printer setting is not changed, nothing
  is added to the database, and a store without Electronics sees nothing new. No bill prints on
  A4 yet: the invoice itself comes in the next tasks.
- The total in words (`A4-03`, `src/shared/amountInWords.ts`): "Rupees Forty-Two Thousand Five
  Hundred Only", with paise ("and Fifty Paise"), lakh and crore for rupees, taka and Nepali and
  Sri Lankan rupees, thousand and million for dirhams and dollars, and the currency code for any
  other currency. It uses whole minor units only. Nothing in the app shows it yet; the A4
  invoice will.
- The A4 invoice layout (`A4-04`, `src/shared/invoiceA4.ts`, `src/shared/a4Page.ts`): a sale becomes
  one A4 page with the store and its GSTIN, TAX INVOICE (or INVOICE for a store with no GSTIN),
  the invoice number, date and place of supply, a "Bill to" box with the customer's address, phone
  and GSTIN, a table of lines (HSN, quantity, rate, discount, taxable amount, tax and amount) with
  the serial or IMEI number and warranty end date under each device, a tax summary by HSN and rate
  (CGST, SGST, IGST, CESS), the totals, the total in words, payments and refunds, the return
  window, a signature line and "Page x of y". A long bill repeats its column headings on each page,
  never splits a line across pages and keeps the totals together. A reprint shows DUPLICATE / REPRINT
  and a voided sale shows VOIDED, as a banner and a faint mark across the page. The device wording
  is shared with the receipt. Nothing prints it yet: the printing and the buttons come in A4-05 and
  A4-06.
- Printing the A4 invoice (`A4-05`): two new channels, `invoices:preview` (the page, for a preview
  frame) and `invoices:print` (sends it to the invoice printer as A4), both for electronics
  stores. They need the same permission as a receipt, and a reprint needs `sale.reprint` and
  prints DUPLICATE / REPRINT. A reprint is recorded as `sale.reprinted` with the format `a4`, and
  the audit viewer shows "(A4 invoice)". The buyer's address and GSTIN are read from the
  customer record when the invoice prints, and the return window comes from the return policy.
  A print refuses with a plain message when A4 invoices are off or no printer is chosen, and a
  printer that fails never changes the saved sale. `PrintingService.resolveBillFormat()` says
  whether bills print as receipts or on A4 (A4 only when "this is my only printer" is on), and
  `printA4Html()` prints any A4 page, ready for the return credit note and the statements.
  Nothing on screen uses it yet: the buttons come in A4-06.
- The A4 invoice on the sale screens (`A4-06`): while Electronics is on and A4 invoices are on, the
  completed-sale dialog has **Print A4 invoice** beside **Print receipt**, and the sale detail on
  **Sell → Sales** has **Reprint A4 invoice** beside **Reprint receipt**. A reprint asks a cashier
  for a manager's approval, as before, and shows the DUPLICATE / REPRINT page. **A4 invoice
  preview** shows the page before it prints. If the invoice does not print, the dialog says the
  sale is saved and offers **Try again**. With **Print after checkout** set to the invoice, it
  prints by itself. With **This is my only printer** on, there is one button (**Print**, **Print
  again**, **Reprint**), the receipt button and receipt preview are gone, and the receipt never
  prints by itself. A store without Electronics sees no change and never asks for the setting.
  The preview is drawn on the screen from the invoice document, not in a frame, because the
  app's security rules allow no frames.
- Devices on the A4 invoice (`A4-07`): tests with a bill of 12 dual-SIM phones (every IMEI and
  warranty line appears once, the amounts add up, and printed on paper it runs to two pages with the
  column headings repeated and the totals together) and with exchanges. The replacement bill of an
  exchange now shows **Credit: goods returned (CN…)** for what the returned device was worth and
  **Paid** only for the difference, because the books record the whole replacement bill as paid
  and the invoice would otherwise say the customer paid more cash than they did. If the new phone
  costs less, the credit covers the whole bill and no cash line is shown. The original invoice
  still lists the device that came back, with the refund line.
- The return credit note on A4 (`A4-08`, `src/shared/creditNoteA4.ts`): two new channels,
  `returns:preview-credit-note` and `returns:print-credit-note`, for electronics stores. The page
  has the store and GSTIN, CREDIT NOTE, the credit note number, the invoice it is against and its
  date, who handled it and who approved it, a "Credit to" box with the customer's current address,
  each returned item with its IMEI or serial number, its condition and what happens to the goods
  (back into stock, set aside, written off), the reason, the tax credited, the total credit in
  words, how it was refunded (cash, UPI, or credited to the account) and a signature line. It works
  for a return on an invoice and for one without an invoice. A duplicate (asked for, or any print
  after the first 15 minutes) shows DUPLICATE / REPRINT and needs the reprint permission; every
  print is recorded as `return.printed` or `return.reprinted` with the format `a4`. On the return
  screens, **Print A4 credit note** and **Reprint A4 credit note** sit beside the receipt button,
  with **Show A4 credit note** to preview it; if it does not print the screen says the return is
  saved and offers another try. With **This is my only printer** on there is one button (**Print**
  or **Reprint**), the receipt is hidden, and the credit note prints by itself after a return is
  recorded. A store without Electronics sees no change.
- The customer statement on A4 (`A4-09`, `src/shared/customerStatementA4.ts`): a new channel,
  `customers:print-statement-a4`, for electronics stores. The page has the store and GSTIN,
  ACCOUNT STATEMENT, the period and who printed it, a "Customer" box with the current address,
  phone and GSTIN, the balance brought forward, each sale and repayment with its running balance
  (a reversed repayment is marked), and the closing balance. Under it, **Devices bought** lists
  each phone or device with its IMEI or serial number, the invoice and the warranty end date, and
  marks a device that was returned. A long statement runs over several pages and repeats its
  heading and page numbers. On the customer account window, **Print A4 statement** sits beside
  **Print statement**; with **This is my only printer** on there is one button (**Print statement**).
  Also fixed: a store or customer name containing `<` in the page footer could break out of the
  page styles; it is now escaped for every A4 page.
- The supplier payment voucher and supplier statement on A4 (`A4-10`, `src/shared/supplierA4.ts`):
  two new channels, `suppliers:print-payment-voucher-a4` and `suppliers:print-statement-a4`, for
  electronics stores. Both show the store and GSTIN and the supplier's current name, address, phone
  and GSTIN. The voucher lists the bills it settles and what stays on account, the amount in words,
  a line for the supplier's signature and one for the store, and **REVERSED - NOT PAID** with the
  reason when the payment was undone. The statement lists each bill, payment and credit note with
  the running balance, the totals and what the store owes (or the advance it holds). On the
  statement window, **Print A4 statement** and **A4 voucher** sit beside the receipt buttons; with
  **This is my only printer** on there is one button each, and the voucher printed after a payment
  goes to A4. Each A4 voucher print is recorded as `supplier.voucher_printed` with the format `a4`.
- The customer repayment receipt on A4 (`src/shared/customerReceiptA4.ts`): a new channel,
  `customers:print-repayment-receipt-a4`, for electronics stores. It is headed PAYMENT RECEIVED and
  says "Not a tax invoice", like the receipt-printer copy, and shows the customer's current
  address and GSTIN, how it was paid, the invoices it settles, what stays on account, the amount
  in words and what the customer owes. A reversed repayment shows **REVERSED - NOT RECEIVED**.
  On the customer account window, **A4 receipt** sits beside **Receipt** on each repayment; with
  **This is my only printer** on there is one button, and the receipt printed after **Collect
  payment** goes to A4. Each A4 print is recorded as `credit.repayment_receipt_printed` with the
  format `a4`. With this, every bill an electronics store makes has an A4 version.
- Tests that guard the A4 feature as a whole (`A4-11`): every A4 channel is closed while Electronics
  is off; a store that never turns A4 on has no invoice printer setting; turning it on leaves the
  receipt printer setting untouched; the setting comes back after a backup and a restore; and a
  200-line invoice builds in well under a second. Each document already has its own tests for a
  printer that is off, missing or failing, for "only printer" mode and for stores without
  Electronics.
- Save as PDF (`A4-14`): every A4 page (invoice, credit note, customer statement and receipt,
  supplier voucher and statement) can be saved as an A4 PDF file instead of being printed, for
  emailing. A **Save as PDF** button sits beside each A4 button; StorePro asks where to save the
  file. Closing the window saves nothing and changes nothing. A saved invoice or credit note counts
  as a copy: it carries the DUPLICATE banner when it is a reprint, follows the same permission and
  manager-approval rules, and is recorded in the audit log with the output `pdf`.

- A5 and copies (`A4-17`): the invoice printer setting has a **Paper size** of **A5 sideways** (half a
  sheet, 210 × 148 mm) as well as A4, and **Copies of a new invoice** (1 to 3). With 2 copies a new
  invoice prints as ORIGINAL FOR RECIPIENT and DUPLICATE FOR SUPPLIER; with 3, as ORIGINAL FOR
  RECIPIENT, DUPLICATE FOR TRANSPORTER and TRIPLICATE FOR SUPPLIER. A reprint and a PDF are always
  one page. The test page, every A4 document and Save as PDF follow the chosen paper. The change is
  recorded in the audit log as `a4Paper` and `a4Copies`.

- Store logo (`A4-16`): **Manage → Settings → Invoice printer (A4) → Store logo** takes a PNG or JPEG
  picture smaller than 150 KB. It prints above the shop name on every A4 page, including PDFs
  and reprints (up to 55 × 20 mm; smaller on A5). The screen preview does not draw it. It is part of
  a backup. Adding, replacing or removing it is recorded in the audit log (the picture itself is
  not).

- Forgot password (`FP-01` to `FP-06`, plan in `docs/planning/FORGOT_PASSWORD_PLAN.md`, database
  migration 24). The sign-in screen now has **Forgot your password?**. A shop has no email, so an
  administrator gets back in with a **recovery key**: 24 letters and numbers, made once in the
  account menu (**Recovery key**) and shown only once, to keep on paper. With the username, the key
  and a new password, the administrator chooses a new password; nobody is signed in by it. The key
  works once and is deleted, wrong tries are slowed down (a counter of their own, so they don't
  block normal sign-in), the answer is the same for a wrong key and an unknown username, and a
  password reset by key lifts a sign-in block. Only a hash of the key is stored, in the new table
  `recovery_keys`. Making a key needs the current password and replaces the old key. An
  administrator without a key sees a reminder at the top of every screen. Staff (cashier, manager,
  inventory operator) are told to ask an administrator, who resets the password in Users as before.
  First-run setup makes the first key too: after **Finish setup** a "Save your recovery key" screen
  shows it before the app opens (`FP-07`). Making a key, a reset by key and a failed try are in the
  audit log. Three new channels:
  `auth:reset-with-recovery-key` (public), `auth:get-recovery-key-status` and
  `auth:create-recovery-key` (signed in).

### Changed

- The sale keeps the customer's name, address, phone and GSTIN as they were when it was made
  (`A4-15`, a new table `sale_customer_details`, database migration 23). An A4 invoice, and the
  credit note of a return on that invoice, show these details, so a reprint matches the first print
  even if the customer's record is changed later. A sale made before 1.2.1 has none kept and shows
  the customer's current details. The table starts empty and is only added to; a store that never
  prints on A4 sees no change.
- The app version is 1.2.1.

### Not in this release

- A4 for stores without Electronics. This is in Phase B of the plan.
- Forgot password by email or SMS code, and recovery keys for staff who are not administrators.
- E-invoicing (IRN and QR code), e-way bills and sending an invoice by email or WhatsApp.

## 1.2.0 (in progress)

Release 1.2 adds the Electronics module: serial and IMEI numbers, warranty and device returns. The
plan is in `docs/planning/RELEASE_1_2_TASKS.md`. Only the foundations are built so far: the serial,
warranty and device-return screens come in the next phases.

### Added

- Phase 13 (decisions and design): the serial-number, warranty and device-return policies are
  written down in `docs/electronics.md` and `docs/returns.md` §16.
- Two new permissions (migration `0021`, task `R12-05`): `serial.edit` (correct a serial number)
  and `serial.override` (bring in or sell a device with no serial number). Administrators and
  managers hold both; a cashier needs a manager's approval. See `docs/permissions.md`.
- The serial-number tables (migration `0022`, task `M25-01`): a device record, an append-only
  history, the warranty months on a sale line, serials on a held bill, and views that work out
  each device's status. Stock must equal the devices in stock, and the database itself refuses
  a double sale, a double return, a return on the wrong invoice and a duplicate serial.
  Nothing in the app uses them yet.
- The serial service (`M25-02`): cleaning and checking of serial and IMEI numbers (a second IMEI for
  Dual-SIM phones, the IMEI check digit as a warning, never an error), bringing devices in against a
  goods-receipt or adjustment line, finding a device by either IMEI, and its history. A device with
  no serial needs the `serial.override` permission and a reason. New audit entries are listed in
  `docs/audit-log.md`.
- Serial tracking on a product (`M25-03`): while Electronics is on, the product screen has a
  **Serial numbers and warranty** section. Tracking can be switched on only at zero stock, for a
  product that tracks stock and is counted in whole units, and off only when no device is in stock
  or faulty. A tracked product must keep tracking stock and keep whole-number units.
- Receiving stock with serial numbers (`M25-04`): with Electronics on, the goods-receipt screen asks
  for one serial number per unit of a tracked product. Paste a list or scan one by one; a Dual-SIM
  phone takes both IMEI numbers on one line; a lone `-` means no serial number and needs a reason
  and the `serial.override` permission. The count must match the quantity. The devices are added in
  the same step that adds the stock, so a refused serial adds nothing. A draft receipt keeps no
  serial numbers; they are entered when the receipt is posted.
- Opening stock and adjustments with serial numbers (`M25-05`): with Electronics on, adding stock
  of a tracked product needs one serial number per unit, and removing stock (damage, loss, expiry)
  or correcting a stock count names the devices that go out. A product that already has stock is
  switched on with **Enable serial tracking**: the units are counted out, tracking is switched on
  and the devices are counted back in with their serial numbers, all in one step. If anything is
  refused, stock and tracking stay as they were. **Import serial numbers** on the Inventory screen
  brings in devices from a CSV file as opening stock. The whole file is checked first, every
  problem is listed with its row, and one bad row stops the whole file.
- Selling devices (`M25-06`, `M25-07`): with Electronics on, a product that tracks serial numbers is
  sold one device at a time. Scan or type a serial number or IMEI in the scan box and the device goes
  on the bill; or add the product and type the serial number under its line. Each unit needs a
  device, a device can be on one line only, and one that is not in stock is refused with its status.
  A held bill keeps the devices picked, and checks them again when it is resumed and again at
  checkout (holding reserves nothing). Checkout marks each device sold on its line and copies the
  warranty months onto the line, in the same step as the sale: if anything fails, nothing is saved. A
  device sold in the meantime refuses the sale. Voiding a sale puts its devices back in stock. A
  device with no serial number is sold only with `serial.override` and a reason.
- Serial numbers and warranty on the invoice (`M25-08`): the receipt (58 mm and 80 mm) and the
  invoice screen show each device's serial number or IMEI under its line, with the warranty length
  and the last day it covers, or "No warranty". The end date is the sale date on the store's
  calendar plus the months saved on the sale line, so a later change to the product's warranty
  never changes a device already sold. A voided sale still prints its devices, with the voided
  banner. Nothing changes for plain goods or when Electronics is off. There is no separate A4
  invoice in StorePro yet; when one is added it must read the same `serials` on each sale line.
- Correcting a serial number (`M25-09`): a mistyped serial or IMEI is corrected with a reason, by
  someone with `serial.edit` (a cashier asks a manager, and the approver is saved). The device keeps
  its id, history and sale link; the correction is a new history entry, the old values stay, and the
  invoice and lookups show the new number. The new number is checked as when a device comes in (no
  clash with another device, the IMEI check digit asks for a confirmation). Giving a device with a
  `PENDING-SERIAL-` number its real serial is the same step, recorded as a `backfill` and needing no
  reason. Audited as `serial.corrected`. The screen for it comes with the warranty lookup (`M25-11`).
- Stock and devices stay together (`M25-10`): a tracked device can no longer be taken back, sent to a
  supplier or put back in stock by reversing a supplier note without its serial number being named, so
  stock always equals the devices in stock. A return without an invoice of a tracked product
  is refused with a clear message and nothing is saved (a return on an invoice names its devices
  since `M25-13`); a supplier return of a tracked product is refused for
  Release 1.2, and so is reversing an older supplier note that would put such a product back in stock.
  Products with no serial numbers, and stores with Electronics off, are not affected. New tests cover
  receive, sell, void, adjust, count, enable tracking and CSV import, double sales, failed saves,
  permissions and the module off.
- Warranty lookup (`M25-11`): the **Stock → Serial numbers** screen finds a device by its serial or
  IMEI number, an invoice number, or the customer's phone number (4 digits or more). For each device
  it shows the product, where it is (in stock, sold, faulty, written off), the invoice, date and
  buyer, and **In warranty** or **Expired** with the last covered day (that day still counts). A
  voided sale or a returned device says why it has no active warranty. Its full history can be
  opened, and the serial number can be corrected, or filled in for a device with a temporary number
  (a cashier asks a manager). Shows up to 25 devices at a time. The end date is always worked out
  from the sale date and the months saved on the sale line (`M25-12`), so a later change to the
  product's warranty never changes a device already sold.
- Device reports (`M19-16` to `M19-18`), on the **Reports** screen while Electronics is on:
  **Devices in stock** lists each device with its serial number, the date it came in and the
  supplier, with a filter for in stock, faulty (returned and set aside), written off, sold or every
  device, a mark and a filter for devices still on a placeholder number, and totals by status.
  **Warranty** lists warranties that end today or in the next 30, 60 or 90 days, soonest first, with
  the customer and phone number, so the shop can call them. **Devices sold** lists the devices sold in
  a period with the buyer, invoice and warranty end, and counts by day and by product; a voided sale
  is left out and a device that came back is marked. All three save as CSV. A test (`M19-19`) checks
  that in stock, sold, faulty and written-off devices add up to every device ever received, and that
  the stock report equals the device report.
- Backup and restore tests for devices (`M20-09`): a store with a full device history (receiving,
  sales, sealed and faulty returns, a void, an exchange, a write-off, a placeholder device, a
  corrected serial number and a held bill) is backed up and restored onto a blank store. Every
  device row, its history, its warranty and every device report come back exactly, the history still
  cannot be changed, and the restored store carries on selling and taking devices back. A second
  test restores a Release 1.1 backup into 1.2: every figure is kept, no device rows appear and
  Electronics stays off. The test store helper is now shared in `src/main/backup/test/`.
- User guide for electronics shops (`DOC-05`, `docs/user-guide-release-1-2.md`): switching Electronics
  on, setting a product to track serial numbers, going live with stock already on the shelf (enter or
  import the serial numbers), receiving devices, selling by serial number, the warranty lookup,
  correcting a serial number, taking a device back and exchanging it, the three device reports, and
  checking the shelf against StorePro each week. Every button and message in it was checked against
  the screens.
- Release 1.2 acceptance test plan (`M30-20`, `docs/planning/ACCEPTANCE_1_2.md`): 17 areas (serial
  tracking, serial and IMEI rules, receiving, selling, printing, warranty lookup, device returns and
  exchanges, reports, stock equals devices, backup and upgrade, failures, keyboard and speed,
  permissions, a shop without Electronics, installation, the pilot) with each case marked Auto
  (named test file) or Manual. Every automated case passes; the manual cases, the pilot, and the
  owner's invoice wording are still open.
- Speed test with 50,000 devices (`M30-19`, `npm run test:perf`): 20 tracked products, 500 goods
  receipts, 5,000 invoices to 200 customers, and 500 returns. On the development machine finding a
  device while billing takes under 1 ms (target 100 ms), a warranty lookup by serial, IMEI, invoice
  or phone number under 5 ms (target 300 ms), a 5-device checkout about 115 ms (target 500 ms),
  receiving 100 devices about 30 ms, the device reports under 250 ms, a CSV of all 50,000 devices
  under 1 second, and the check that stock equals devices 45 ms. No query needed changing.
- Failure tests for devices (`M30-18`): a failure part-way through receiving devices, selling them,
  voiding a sale, taking devices back, or an exchange (at a device, or at the last audit entry after
  everything else was written) keeps nothing: no document, no device event, no stock change, no used
  document number, and stock still equals the devices in stock. The same request then works with the
  same invoice, receipt or return number. A separate test kills a real process (no shutdown code
  runs, as in a power cut) while it is writing a receipt, a sale or a return of devices: the next
  start finds none of it, the data checks pass and the shop carries on; a sale committed just before
  the kill is found whole.
- Keyboard-only test of the device flow (`M30-17`): receiving devices (open the order, type the serial
  numbers, post and confirm), selling one by its serial number (scan, F12, complete), looking up its
  warranty and history, and taking it back as faulty are each done with Tab, Enter and typing, with
  no mouse click. No screen needed a change. The Tab-and-Enter helpers are in
  `src/renderer/src/test/keyboard.ts`. In the test, choosing from a drop-down is sent as the change a
  browser makes, because the test environment does not move a drop-down with the arrow keys.
- Upgrade test from Release 1.1 (`M30-16`): a grocery store's 1.1 database (credit sales, a
  repayment, a return, a void, a held bill, a supplier bill, price lists and an offer) is opened by
  1.2. Only the two 1.2 migrations run, a safety backup of the 1.1 file is made first and is itself
  unchanged, and every existing row and view is identical afterwards. The only additions are the
  five empty device tables and the two new permissions (a cashier gets neither). Electronics stays
  off, the device reports refuse to open, the printed statement and every report read as before,
  and the store keeps selling, returning and voiding the ordinary way. Switching Electronics on
  later changes none of the old figures.
- Devices on the customer's account (`M25-16`): the account page has a **Devices bought** table with
  each device's serial number, the invoice and date, and where its warranty stands (in warranty or
  expired with the end date, no warranty, or returned). The printed account statement ends with the
  same list under **DEVICES BOUGHT**. A device is listed for the customer it was last sold to, so a
  device sold on to someone else after a return moves to the new buyer, and a device on a voided
  sale is not listed. Nothing shows while Electronics is off, and anyone who can see customers can
  see the list.
- Exchanging devices (`M25-14`): on **Exchange goods**, a device on the invoice is chosen device by
  device, with the same conditions as a return, and a replacement item that tracks serial numbers
  needs one device per unit. A serial number can be scanned or typed in the new box, or under the
  line. The exchange cannot be recorded until every new device is named and is in stock. A device sold
  with no serial number needs a reason and a manager's permission, as at the till. The return half
  and the new bill are still saved together or not at all, and stock still equals the devices in
  stock. A device handed back in the same exchange cannot be picked again as the replacement; sell it
  on a new bill instead.
- Returning devices (`M25-13`): on **Take a return**, an invoice line of a product with serial numbers
  lists its devices, and each is given its own choice: not coming back, sealed (back into stock),
  opened (back into stock), faulty (set aside, not in stock and not sellable) or beyond use (write
  off). The refund follows the devices chosen. A device must have been sold on that invoice line and
  not returned since; a faulty device is never put back into stock; the return and every device's
  history entry are saved together, and the audit entry lists each device with its condition. Stock
  goes up only for devices put back, so it still equals the devices in stock. A return still needs
  `return.create`, so a cashier asks a manager, who is recorded on each device's history. The
  exchange takes a device back in the same way (`M25-14`). Devices sold before a product tracked serial numbers cannot be returned by serial number.
  The temporary block on returns of tracked products (`M25-10`) is gone; returns without an invoice
  and supplier returns of tracked products are still refused.
- The Electronics module is now available (`R12-06`): an administrator can switch it on in
  **Settings → Modules**. Switching it off hides it and never deletes data.

### Changed

- The app version is 1.2.0.

### Not in this release

- Warranty claims (`M25-15`) and their `warranty.manage` permission are postponed, so the Users
  screen shows no permission that nothing uses.
- No default electronics tax classes or HSN codes are added yet. They wait for a GST
  practitioner's answer.

## 1.1.0 (in progress)

Release 1.1 adds supplier dues, customer credit, enhanced returns and configurable pricing. The
plan is in `docs/planning/RELEASE_1_1_TASKS.md`.

### Added

- Phase 8 (decisions and foundations): the credit, supplier-payment, returns and pricing policies
  are recorded in `docs/customers.md`, `docs/purchasing.md`, `docs/returns.md` and
  `docs/pricing-and-tax.md`; the shared ledger design is in `docs/ledgers.md`.
- Eight new permissions (migration `0008`): `credit.sell`, `credit.collect`, `credit.override`,
  `supplier.pay`, `purchase.return`, `return.noinvoice`, `price.manage`, `report.profit`.
- Supplier dues, database only so far (migration `0009`, task `M15-08`): tables for supplier
  payments, payment allocations, supplier credit notes and ledger entries, and views that work
  out each supplier's balance and each bill's paid state. See `docs/ledgers.md` §12.
- Supplier opening balance (`M15-09`): enter what was already owed to a supplier, once, from
  **Stock → Suppliers**. Remove it with a reason to correct it.
- Supplier payments (`M15-10`): record money paid to a supplier by cash, UPI, bank transfer or
  cheque, numbered `PV000001` onwards.
- Setting supplier payments against bills (`M15-11`): a payment can settle one or more bills or
  stay on account, and **Purchases → Goods received** shows each bill as unpaid, part-paid or
  paid.
- Reversing a supplier payment (`M15-12`): undo a payment entered by mistake, with a reason. The
  payment stays on record, marked reversed, and its bills show as unpaid again.
- Supplier payment terms and due dates (`M15-15`): set the days a supplier gives to pay; each bill
  received gets a due date, and **Purchases → Goods received** shows bills that are overdue.
- Supplier returns and credit notes (`M15-13`, `M15-14`): **Returns** on each row of
  **Stock → Suppliers**. Send goods back from a received bill (stock goes down, what you owe goes
  down by the bill cost), record a credit note with no goods, set the credit against bills, or
  reverse it. No GST is worked out. **Opening balance**, **Edit** and **Archive** moved into a
  **More** menu on the row. Migration `0020`.
- Supplier statement (`M15-16`): **Statement** on each row of **Stock → Suppliers** lists the
  opening balance, bills, payments, credit notes and reversals for a range of dates, with the
  balance after each line, the balance brought forward and the closing balance.
- Supplier dues on screen (`M15-17`): **Stock → Suppliers** shows what is owed to each supplier
  and how much is overdue, with a filter for both. **Pay** records a payment and sets it against
  the bills you tick, oldest first. **Reverse** on a payment line of the statement undoes it, with
  a manager's approval when needed.
- Printing for supplier dues (`M15-18`): a payment voucher for the supplier to sign (from the
  **Pay** dialog or the statement), and the supplier statement, on the receipt printer's 58 mm or
  80 mm roll. Each voucher print is audited.
- Customer credit, database only so far (migration `0010`, task `M17-04`): an **On account**
  payment method, credit settings on customers, tables for repayments, their allocation to
  invoices and credit entries, and views that work out each customer's balance and each credit
  invoice's paid state. The new method stays hidden until pay on credit is built. See
  `docs/ledgers.md` §13.
- Customer credit limits (`M17-05`): **Credit** on each customer allows them to buy on credit up
  to a limit of their own or the store default. A cashier needs a manager's approval to change it.
  **Settings → Customer credit** holds the default limit and the days after which money owed
  counts as overdue.
- Pay on credit at the counter (`M17-07`): **On account** in **Take payment** puts all or part of a
  bill on the customer's account, for customers allowed credit. Reports show it as **Sold on
  credit**, not as money collected.
- Credit limit at checkout (`M17-08`): the bill shows what the customer owes and how much more is
  allowed; a sale on account over the limit needs a manager's approval, recorded in the audit log.
- Customer repayments (`M17-09`): record money a customer pays back, numbered `RCP000001` onwards.
  It lowers what they owe and is never counted as a sale. Service and channels; the screen comes
  with `M17-14`.
- Setting repayments against invoices (`M17-10`): a repayment can settle one or more credit
  invoices or stay on account; each invoice shows as unpaid, part-paid or paid, and as overdue
  after the store's overdue days.
- Reversing a customer repayment (`M17-11`): undo a repayment recorded by mistake, with a reason
  and a manager's approval; it stays on record, marked reversed.
- Voids and returns on credit sales (`M17-12`): a void takes the sale off the customer's account
  and puts its repayments back on account; a return goes back on the account first, up to what the
  invoice still owes, and only the rest is paid in money. The return receipt says "Credited to
  account".
- Customer account screen (`M17-13`): **Account** on each customer shows what they owe against
  their limit, unpaid invoices with their age, repayments (with **Reverse**), and the account
  statement for a range of dates.
- Customer dues on screen (`M17-14`): the Customers list shows what each customer owes and has
  overdue, with a filter for both; **Collect payment** records a repayment and sets it against the
  invoices you tick, oldest first; the picker at the counter shows what a customer owes.
- Printing for customer credit (`M17-15`): a repayment receipt headed "Payment received" (not a tax
  invoice), from **Collect payment** or the account screen, and the customer's account statement,
  on the receipt printer. Each receipt print is audited.
- Credit reminders (`M17-16`): **Reports → Credit reminders** lists customers who have owed money
  for longer than a chosen number of days, with phone numbers, and saves it as CSV. Nothing is sent.
- Owed to us and We owe reports (`M19-10`, `M19-11`): **Reports → Owed to us** shows who owes the
  store money, and **We owe** whom the store owes, each split into 0–30, 31–60, 61–90 and over 90
  days (payments settle the oldest money first), with overdue and due-this-week amounts for
  suppliers. Both save as CSV and add up to the account balances.
- Profit and margin report (`M19-12`): **Reports → Profit** (administrators and managers) shows
  sales before tax, cost of goods sold, profit and margin by day, category and item, using the cost
  recorded on each bill line when it was sold. Lines with no cost price are shown apart. Saves as CSV.
- Credit and collections on the dashboard (`M19-13`): **Reports → Overview** shows money collected
  in the period (payments on bills plus customer repayments, by payment method, kept apart from
  sales), and what customers owe and what the store owes today.
- Sales by cashier, category and customer (`M19-14`): **Reports → Sales by** splits the period's
  sales three ways; each split adds up to the sales report, and saves as CSV.
- Reconciliation tests for the new reports (`M19-15`): owed to us, we owe, collected, profit and
  sales-by are checked against figures worked out from the raw tables after 460 random actions.
- Backup and restore tests for 1.1 data (`M20-08`): ledgers, price lists, offers and credit notes
  come back exactly after a restore, and an MVP (schema 7) backup restored into 1.1 keeps every
  balance and figure.
- Upgrade test from the MVP (`M30-11`): a schema 7 database with sales, purchases, a void, a return
  and an expense is opened by 1.1; every 1.1 migration runs, a safety backup of the MVP file is made
  first, and no existing figure, balance or document number changes.
- Failure tests for credit, repayments and exchanges (`M30-13`): when the last save step fails, a
  credit sale, a repayment and an exchange leave nothing half-saved, use no invoice or receipt
  number, and work exactly once when tried again.
- Keyboard-only test for the 1.1 counter jobs (`M30-12`): a credit sale to a customer with their own
  price list, choosing the customer and "On account" with Tab and Enter, then a full repayment and an
  exchange, with a check that no mouse or touch input was used.
- Performance tests for 1.1 (`M30-14`): 20,000 customers with 200,000 account entries, a supplier
  with 25,000 entries and customers on their own price lists. The price of each scanned item takes
  under a millisecond. The test found two slow lookups and they are fixed: one customer's balance
  (385 ms to 4 ms) and the customer search (340 ms to 30 ms).
- Acceptance test plan for 1.1 (`M30-15`): `docs/planning/ACCEPTANCE_1_1.md` lists the cases for supplier
  dues, credit, returns and exchanges, pricing, reports, backup and upgrade, failures, keyboard use,
  permissions, installation and the pilot, with how each is checked and a results log. Also a new
  test that an exchange on a credit invoice that still owes money is refused and saves nothing.
- Documents for the release (`DOC-03`, `DOC-04`, `PILOT-02` preparation): a guide for the new jobs
  (`docs/user-guide-release-1-1.md`), release notes with how to upgrade from the MVP and how to go
  back (`docs/release-notes-1.1.md`), a new section 6 in `docs/backup-and-recovery.md`, and a plan
  and daily check sheet for the pilot (`docs/planning/PILOT_1_1.md`). The pilot itself has not
  started.
- Import customers from CSV (`M17-17`): **Customers → Import CSV** adds customers with their
  opening balances and credit settings, checking every row first and saving all or nothing.
- Whole-account tests for customer credit (`M17-18`): the balance, statement, list and reports are
  checked against figures worked out from the raw rows after a month of activity and after 300
  random actions.
- Customer opening balance (`M17-06`): enter what a customer already owed at go-live, once, from
  **Customers**. Remove it with a reason to correct it.
- Return policy settings (`M16-08`): **Settings → Returns** holds the return window (7 days to
  start) and whether a manager can approve a return after it. A product can be marked **Cannot be
  returned**.
- Return policy enforced (`M16-09`): a return after the window needs a manager to accept it (or is
  refused if the store never takes late returns), and the audit entry says so. A product marked
  **Cannot be returned** is never taken back. The return screen shows both.
- Refund to store credit (`M16-10`): a refund can be put on the customer's account instead of
  being paid out. It is credit held for them, used up by their next sale on account.
- Returns without an invoice (`M16-12`): off until the owner sets a limit in **Settings →
  Returns**. A manager approves each one, a reason is needed, and the refund is the catalogue price
  or an amount entered. They show in the stock ledger, the customer's account and the sales report.
  No tax is recorded on them (migration `0012`).
- Exchange in one step (`M16-13`): **Sales → Returns → Exchange goods** takes the goods back and bills
  the replacement on one screen. The difference is paid or refunded once. The return and the bill
  are saved together, or not at all, and linked (migration `0013`).
- Return reasons (`M16-14`): each returned item is given a reason (Damaged, Wrong item, Expired,
  Changed mind, Other to start). The list is changed in **Settings → Return reasons** (migration
  `0014`).
- Returns report (`M16-15`): **Reports → Returns** shows what came back by reason, goods, cashier,
  item and day, with the value refunded and the goods written off, and exports it as CSV.
- Price list tables (`M10-08`, migration `0015`): the database can now hold price lists, prices with
  a smallest quantity or a date range, and a list for each customer. Nothing uses them yet.
- Price rule (`M10-09`): one shared function chooses a line's price from the customer's list, the
  Standard list or the catalogue, by quantity and by date. Billing does not use it yet.
- Price lists screen (`M10-10`): **Price lists** in the Stock menu. Add lists, set prices (with a
  smallest quantity or a date range), set many prices a percentage over or under the catalogue
  price, and import prices from CSV. For administrators and managers.
- Customer price lists on the bill (`M10-11`, migration `0016`): give a customer a price list from
  **Customers → Price list**. Their bills are priced from it, then from the Standard list, then the
  catalogue price, and the bill says where each price came from. Typing a different price still
  needs the price override permission. Each sale remembers the list and where each line's price
  came from, and the sales list and invoice show it. Prices can never go above the MRP.
- Quantity prices (`M10-12`): on **Price lists**, set "10 or more at a lower price" for a product.
  The bill tells the cashier which quantity price applied.
- Scheduled price changes (`M10-13`): start a new price on a later day, see every price a product
  has had, and keep the old price in the history. Bills already made keep their prices.
- Offers (`M10-14`, migration `0017`): on **Price lists → Offers**, take a percentage or an amount
  off a product or a whole category for a few days. Offers do not stack unless marked "can
  combine". The bill names the offer and the invoice keeps it.
- Warning for prices under the cost (`M10-15`, migration `0018`): a list price, quantity price,
  scheduled price, bulk change, CSV import or offer that sells under the cost, or leaves less than
  the new **Minimum margin** setting, is warned about first. People who may set prices can choose
  **Save anyway**; it is noted in the audit log.
- Bill calculation check (`M10-16`): a test over 60 random bills priced from lists, quantity
  prices, scheduled prices and offers shows the bill totals still match the calculation exactly.
- Held bills keep their price (`M10-17`, migration `0019`): a bill held at a list, quantity or offer
  price can be paid at that price later without a price override, even if the price has changed. A
  price typed by hand still needs the override. Tests also cover which price wins and reprints.

### Changed

- The app version is 1.1.0.
- Customers list: the row actions no longer crowd the table with icons. **Collect payment** and
  **Account** are labelled buttons, and the rest (edit, credit, price list, delete and so on) are in
  a **More** menu that works with the keyboard.
- Only the main content area scrolls. Before, hidden helper text could stretch the whole page and
  show a second scrollbar that also moved the sidebar.

## 0.1.0

The MVP: billing, catalogue, inventory, purchases, returns, customers, expenses, reports, CSV
import and export, and backup and restore. Release readiness (acceptance tests, user guide, pilot,
hardware sign-off) is still open.
