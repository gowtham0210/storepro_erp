# StorePro — A4 Bills for Electronics Stores: Plan

**Status (2026-12-09):** the decisions are answered (section 3). **Phase A is built (A4-02 to A4-12). Still to do: the pilot print test on real printers (A4-13) and the GST practitioner's review (A4-01).** The plan answers one request from the pilot work: _"An electronics shop wants to print its bill on an A4 sheet. Is that possible?"_ Today it is not. It will be part of **Release 1.2.1**.

**Source:** `docs/printing-and-hardware.md` §1 and §3, `docs/purchasing.md` §16 (says "no A4 layout yet"), `RELEASE_1_1_TASKS.md` M15-18, `RELEASE_1_2_TASKS.md` M25-08 (serial and warranty on "the A4 invoice if present"; there was none).

**Task ID format:** `A4-nn` for now. Give them real module numbers (`M13-nn`, printing) when they are added to a release task file. **Size:** S = up to 1 day · M = 2–3 days · L = 4–5 days. Sizes are placeholders, as in the other task files.

---

## 1. What exists today

| Part                          | How it works now                                                                                                                | Where                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Paper sizes                   | Two only: `58` and `80` (millimetres), as a fixed list in the type, the zod schema, the settings screen and the test print      | `ReceiptPaperWidthMm`, `printerConfigSchema`                       |
| Layout                        | Lines of text with a fixed number of characters (32 or 48), in a monospace font. No columns, no table, no page                  | `src/shared/receipt.ts`, `RECEIPT_WIDTH_COLS`                      |
| Other documents               | Return slip, customer statement, supplier voucher and supplier statement use the same text lines                                | `returnReceipt.ts`, `customerDocuments.ts`, `supplierDocuments.ts` |
| Printer setting               | One printer for the whole device, saved in `app_settings` under the key `printerconfig`                                         | `PrinterRepository`                                                |
| Sending to the printer        | A hidden window prints the HTML silently. No page size is passed, so the driver's own size is used                              | `electronPrinterAdapter.ts`                                        |
| Customer details on a bill    | The sale keeps only the customer's id and name. The address and GSTIN are on the customer record                                | `SaleDetail`, `CustomerInput`                                      |
| Tax parts                     | `CGST`, `SGST`, `IGST`, `CESS` and `TAX` already exist as tax components. The sale already carries a tax summary                | `TaxComponentCode`, `SaleDetail.taxSummary`                        |
| Serial and warranty on a sale | Each sale line carries `serials` with the warranty end date (M25-08)                                                            | `SaleLineDetail.serials`                                           |

**The main point:** an A4 bill is not a wider receipt. The receipt engine writes text by character count. A4 needs a real page: a table with columns, a tax summary, a place for the customer, page breaks and a signature area. So A4 gets its own layout code. It reuses the sale data, the permissions, the reprint rule and the audit trail.

## 2. What the owner gets

An **electronics store** can print every bill on A4 paper:

1. The **sale invoice**, from the sale screen and from **Sell → Sales**, with a preview first.
2. The **return credit note** when a device or goods are taken back.
3. The **customer account statement** (with the **Devices bought** list).
4. The **supplier payment voucher** and **supplier statement**.
5. Each document shows the store, the people involved, a real table, the tax broken down where it applies, and the total in words.
6. On the sale invoice each device shows its **serial or IMEI number** and **warranty end date** under the product name. This is the use that started the request.
7. The customer's name, address, phone and GSTIN are printed on the invoice.
8. A document with several pages repeats its column headings and shows "Page 1 of 2".
9. A reprint says **DUPLICATE**. A voided sale says **VOIDED**. This is the same rule as the receipt.

A shop can keep a thermal printer for the counter as well, or use **only** the A4 printer (see 4.1). A store that is not an electronics store, and an electronics store that does not turn the A4 printer on, sees nothing new.

## 3. Decisions (answered 2026-12-08)

| #   | Question                                           | Answer                                                                                                                                                                                                                                                        |
| --- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | One printer or two?                                | **A separate invoice printer.** If a shop sets up only this printer, it must work on its own for every bill (confirmed 2026-12-08: it has to work as the shop's only printer). Design: an "only printer" switch, see 4.1               |
| D2  | Which stores see it?                               | **Every store (changed in 1.2.2, `A4-18`; the A4 setting decides).** Was: **Electronics stores only.** It follows the Electronics module switch. With the module off, the A4 setting and buttons are hidden and the saved setting is kept                                                                                               |
| D3  | Which documents?                                   | **Whatever bill an electronics store makes:** sale invoice, return credit note, customer statement, supplier voucher and supplier statement                                                                                                                   |
| D4  | Customer details on the invoice                    | **Print them.** The name, address, phone and GSTIN are read from the customer record when the bill is printed. A reprint shows the customer's current details. Copying them onto the sale at the time of sale is a later task (`A4-15`)                       |
| D5  | Wording of the title and the legal lines           | **Include it.** "TAX INVOICE" when the store has a GSTIN, "INVOICE" when it has none. Place of supply, "Authorised signatory" and "computer-generated invoice" are included. A GST practitioner still reviews the wording before a shop relies on it (`A4-01`) |
| D6  | Which release?                                     | **Release 1.2.1.** Release 1.2 is not delayed                                                                                                                                                                                                                 |

## 4. Design

### 4.1 Settings (no database change)

- A new device setting, saved under its own key in `app_settings`: `invoiceprinterconfig`.
  - `enabled` (default off), `printerName`, `paperSize` (`A4` only now; the field is there so A5 can be added later).
  - `onlyPrinter` (default off): "This is my only printer." When on, every bill and slip prints on A4 and the thermal receipt buttons are hidden. When off, the thermal receipt stays as it is and the A4 buttons appear next to it.
  - `autoPrintAfterCheckout`: `none` (default) or `invoice`. In **only printer** mode this is always the invoice.
- A new card **Manage → Settings → Invoice printer (A4)**, with **Test print**, shown only when the Electronics module is on. Administrators only (`settings.edit`). Every change goes into the audit log as `printer.updated`, like the receipt printer.
- The receipt printer setting, its schema and its saved data are **not changed**. A store that upgrades keeps working with no step to take.
- With **only printer** on, the receipt printer setting is ignored for printing. The cash drawer, which belongs to the receipt printer, is not opened. The settings card says so in plain words.

### 4.2 The layout

A new pure module `src/shared/invoiceA4.ts` for the sale invoice, and a small shared page shell `src/shared/a4Page.ts` for the other documents. No Electron code and no dependencies, like `receipt.ts`:

- `buildInvoiceA4(store, sale, customer, options)` returns a plain structured object (header, bill-to, rows, tax summary, totals, words, payments, footer, banners). It is tested without any HTML.
- The page shell turns any A4 document into one HTML page with `@page { size: A4; margin: 12mm }`, a normal proportional font, a real table, headings that repeat on each page, rows that do not split across pages, a total block kept together, and "Page x of y".
- **Sale invoice content, top to bottom:**
  1. Store name, address, phone, email, GSTIN. Title: TAX INVOICE or INVOICE.
  2. Banners: **DUPLICATE / REPRINT** and **VOIDED**, large and clear.
  3. Invoice number, date and time (in the store's time zone), cashier.
  4. **Bill to:** customer name, address, phone, GSTIN. Walk-in sales say "Walk-in customer".
  5. Lines: number, description, HSN, quantity and unit, rate, discount, taxable amount, tax rate, tax amount, line total. Under a device line: `S/N …` or `IMEI …` (and the second IMEI), and `Warranty: 12 months, till 7 Dec 2027` or `No warranty`. This reuses the words from the receipt, so both documents say the same thing.
  6. **Tax summary** grouped by HSN and rate, with each component (CGST, SGST, IGST, CESS). The tax engine decides which components a sale has. The invoice only shows them.
  7. Totals: gross, discount, taxable, tax, round-off, **total payable**, and **the total in words** ("Rupees Forty-Two Thousand Five Hundred Only"), with lakh and crore for India.
  8. Payments and change, the UPI line "Recorded (not verified)" as on the receipt, and any return refunds.
  9. The store's receipt footer, the return window, a warranty line, "Authorised signatory", and "This is a computer-generated invoice".
- **Return credit note:** the invoice it belongs to, each returned item (devices with serial or IMEI), the reason, the refund and how it was paid, and the manager who approved it.
- **Customer statement:** the period, each entry with the balance after it, closing balance, and **Devices bought**.
- **Supplier voucher and statement:** the same content as the 58/80 mm versions, in a table.
- Money stays in whole minor units. Quantities stay in thousandths. No floating-point maths in any document.
- A new helper for the amount in words, with tests for zero, paise, lakh and crore, and other currencies.

### 4.3 Printing

- New channels in `IpcContract`: `invoices:preview` and `invoices:print` for the sale invoice. Same permissions as the receipt: `sale.view` or `sale.create`, and `sale.reprint` for a reprint (a cashier asks a manager, as today). Both refuse unless the Electronics module is on.
- `PrintingService.printDocument` (used by the return slip, statements and supplier documents) gets a format, `receipt` or `a4`, chosen from the settings. The other documents keep their existing channels and permissions.
- The A4 print needs a printer name. If none is set, it refuses with "Choose the invoice printer first" and does not quietly do nothing.
- The printer adapter's `printHtml` gets a page size (`A4`). Electron's `webContents.print` takes `pageSize`; the margins stay in the CSS.
- **The sale is saved before anything prints.** A printer that is off, or missing, never changes the sale. The screen says "Sale is saved, but the invoice did not print" with **Try again**, as for the receipt.
- A reprint adds an audit entry (`sale.reprinted`, with `format: 'a4'`). Voucher prints keep their `supplier.voucher_printed` entry.

### 4.4 Screens

- The completed-sale dialog and the sale detail on **Sell → Sales** get **Print A4 invoice**. The return screen, the customer statement window and the supplier statement window and **Pay** dialog print on A4 when the A4 printer is on.
- In **only printer** mode the buttons say **Print** and the thermal receipt button is not shown.
- The preview is a small white page drawn by the screen itself from the invoice document (`InvoicePagePreview`), so the cashier sees the page before it prints. It is not a frame: the app's security rules allow no frames and no inline styles.
- All of it works from the keyboard, like the rest of billing.

## 5. Tasks

### Phase A — Release 1.2.1

| ID    | Task                                                                                                                                                                                                      | Depends on   | Size |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---- |
| A4-01 | Decisions D1 to D6 are **done 2026-12-08**. Still to do: book a GST practitioner to review the invoice title and legal lines, and write the answers into `docs/printing-and-hardware.md`                   | none         | S    |
| A4-02 | **Done 2026-12-08.** **Invoice printer setting.** Schema, repository (new key), `printers:get-invoice-config` and `printers:set-invoice-config`, the settings card with **Test print**, **only printer** switch, Electronics-only, audit entry, tests | A4-01        | M    |
| A4-03 | **Done 2026-12-08.** **Amount in words** helper (lakh and crore, paise, other currencies) with tests                                                                                                                            | none         | S    |
| A4-04 | **Done 2026-12-08.** **A4 page shell and sale invoice builder** (`a4Page.ts`, `invoiceA4.ts`): all sections in 4.2, repeating headings, page numbers, tax summary by HSN, DUPLICATE and VOIDED banners, tests with 1, 12 and 120 lines | A4-03        | L    |
| A4-05 | **Done 2026-12-08.** **Printing service and adapter:** `invoices:preview` and `invoices:print`, customer lookup, the format choice (`resolveBillFormat()` and `printA4Html()`; each later A4 document switches on it when it is built, because `printDocument` returns a receipt result) (the page size for the adapter and the printer-name check are already done in A4-02), permissions, reprint rule, audit, tests with the fake adapter | A4-02, A4-04 | M    |
| A4-06 | **Done 2026-12-08.** **Sale screens:** **Print A4 invoice** on the completed-sale dialog and on **Sell → Sales**, page preview, retry on failure, auto-print choice, **only printer** behaviour, keyboard tests                    | A4-05        | M    |
| A4-07 | **Done 2026-12-08.** **Devices on the invoice:** serial or IMEI, second IMEI and warranty end date under each device line. Test with a bill of 12 phones that spans two pages, and with an exchange                              | A4-04        | S    |
| A4-08 | **Done 2026-12-08.** **Return credit note on A4** (with serial numbers of the returned devices), and the print button on the return screens                                                                                      | A4-05        | M    |
| A4-09 | **Done 2026-12-08.** **Customer statement on A4**, with **Devices bought**                                                                                                                                                       | A4-05        | M    |
| A4-10 | **Done 2026-12-09.** **Supplier voucher and supplier statement on A4**                                                                                                                                                           | A4-05        | M    |
| A4-11 | **Done 2026-12-09.** **Failure and regression tests:** printer off, printer missing, no printer chosen, sale unaffected; Electronics off hides everything; a grocery store sees nothing new; **only printer** mode for each document; backup and restore keep the setting; a 200-line invoice builds quickly | A4-06, A4-10 | S    |
| A4-12 | **Done 2026-12-09.** **Release 1.2.1:** version, `CHANGELOG.md`, `docs/printing-and-hardware.md`, the user guide for 1.2, remove "no A4 layout yet" from `docs/purchasing.md` §16 and `RELEASE_1_1_TASKS.md`                      | A4-11        | S    |
| A4-13 | **Pilot print test** on a real laser printer and an inkjet printer: margins, page breaks, a long bill, Indian-language store names, the rupee sign. Needs a real shop and a real printer, so it cannot be done on this machine | A4-12        | S    |

**Done when:** an electronics shop can switch on the A4 printer (alone or beside a thermal printer), print every bill on A4 with devices, serial numbers, warranty and tax detail, see "DUPLICATE" on a reprint, and a failed print never loses a sale. A4-13 is checked on real paper.

**Rough effort for Phase A:** about five weeks for one person. A4-02, A4-03 and A4-04 can run side by side, and A4-08, A4-09 and A4-10 can run side by side after A4-05.

### Phase B — later

| ID    | Task                                                                                                                                                                 | Size |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| A4-14 | **Done 2026-12-09.** **Save as PDF** (Electron `printToPDF` and a save dialog), so a shop can email an invoice and its warranty                                                           | M    |
| A4-15 | **Done 2026-12-09** (new table `sale_customer_details`, migration 23; the credit note of an invoice return uses it too). **Copy the customer's name, address and GSTIN onto the sale** when it is made, so a reprint always matches the first print. A small database migration, new columns that are empty for old sales | M    |
| A4-16 | **Done 2026-12-09.** Store **logo** on the documents (saved as the `storelogo` setting; PNG or JPEG under 150 KB, chosen under Settings → Invoice printer)                | M    |
| A4-17 | **Done 2026-12-09.** A5 sideways (half a sheet) as a paper size, and 1 to 3 copies of a new invoice marked "Original / Duplicate / Triplicate" (the words await the GST practitioner, A4-01) | S    |
| A4-18 | A4 for stores that are not electronics stores (for example a grocery store with wholesale customers), by letting the A4 setting follow a store setting instead of the module | S    |

## 6. Risks and things to check

- **Printing to the "System default" printer.** `electronPrinterAdapter.printHtml` returns quietly, without printing, when no printer name is chosen, and the job still reports success. For a receipt this may be acceptable on a test computer, but an A4 invoice must not do it. Plan: the A4 print refuses with a clear message if no printer is set (see 4.3). Check the receipt behaviour on a real Windows computer during A4-13 and, if it is a real problem, fix it as its own change.
- **Only printer mode.** The thermal receipt, the cash drawer pulse and ESC/POS are not used in this mode. A shop that needs the cash drawer must keep the thermal printer. The settings card says so.
- **Credit note content.** The A4 credit note shows the tax credited by component and rate, but not by HSN: the saved return does not keep each line's HSN. Ask the GST practitioner (A4-01) whether that is enough.
- **Tax wording.** An invoice is a legal paper. The layout and wording need a GST practitioner's review (A4-01) before a shop relies on it. StorePro shows what the tax engine worked out. It must never invent a tax part of its own.
- **Reprints and edited customers.** Done in A4-15: a sale made from Release 1.2.1 on keeps the customer's details, so a reprint matches. A sale made before that shows the customer's current details. The user guide says so.
- **Page breaks differ between printers.** Silent printing from a hidden window can ignore a driver's own margins. A4-13 on real paper is the only way to be sure. Do not call the feature finished before it.
- **Preview in a frame.** Checked in A4-06: the app's content security rules (`frame-src 'none'`, no inline styles) do not allow an `iframe` with `srcDoc`. The preview is drawn on the screen from the same invoice document instead. The layout rules (page breaks, margins) are only in the printed HTML, so the preview shows the text, not the exact page breaks.
- **No change for others.** A4 is off by default, follows the Electronics module, adds no database migration in Phase A and does not touch `printerconfig`. A test in A4-11 proves a store that never uses it sees nothing different.

## 7. Not in this plan

E-invoicing (IRN and QR code from the GST portal), e-way bills, invoice number series per branch, and sending an invoice by email or WhatsApp. These need their own decisions.
