# StorePro — A4 Invoice: Plan

**Status (2026-12-08):** a plan only. Nothing is built. It answers one request from the pilot work: _"An electronics shop wants to print its bill on an A4 sheet. Is that possible?"_ Today it is not.

**Source:** `docs/printing-and-hardware.md` §1 and §3, `docs/purchasing.md` §16 (says "no A4 layout yet"), `RELEASE_1_1_TASKS.md` M15-18, `RELEASE_1_2_TASKS.md` M25-08 (serial and warranty on "the A4 invoice if present"; there was none).

**Task ID format:** `A4-nn` for now. Give them real module numbers (`M13-nn`, printing) when they are added to a release task file. **Size:** S = up to 1 day · M = 2–3 days · L = 4–5 days. Sizes are placeholders, as in the other task files.

---

## 1. What exists today

| Part                           | How it works now                                                                                                                                                       | Where                                                    |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Paper sizes                    | Two only: `58` and `80` (millimetres), as a fixed list in the type, the zod schema, the settings screen and the test-print                                              | `ReceiptPaperWidthMm`, `printerConfigSchema`             |
| Layout                         | Lines of text with a fixed number of characters (32 or 48), printed in a monospace font. There are no columns, no table, no page                                      | `src/shared/receipt.ts`, `RECEIPT_WIDTH_COLS`            |
| Other documents                | Return slip, customer statement, supplier voucher and supplier statement use the same text lines                                                                       | `returnReceipt.ts`, `customerDocuments.ts`, `supplierDocuments.ts` |
| Printer setting                | One printer for the whole device, saved in `app_settings` under the key `printerconfig`                                                                               | `PrinterRepository`                                      |
| Sending to the printer         | A hidden window prints the HTML silently. No page size is passed, so the driver's own size is used                                                                     | `electronPrinterAdapter.ts`                              |
| Customer details on a bill     | The sale keeps only the customer's id and name. The address and GSTIN are on the customer record                                                                       | `SaleDetail`, `CustomerInput`                            |
| Tax parts                      | `CGST`, `SGST`, `IGST`, `CESS` and `TAX` already exist as tax components. The sale already carries a tax summary                                                       | `TaxComponentCode`, `SaleDetail.taxSummary`              |
| Serial and warranty on a sale  | Each sale line carries `serials` with the warranty end date (M25-08)                                                                                                   | `SaleLineDetail.serials`                                 |

**The main point:** an A4 invoice is not a wider receipt. The receipt engine writes text by character count. A4 needs a real page: a table with columns, a tax summary, a place for the customer, page breaks and a signature area. So A4 gets its own layout code. It reuses the sale data, the permissions, the reprint rule and the audit trail.

## 2. What the owner gets

1. On the sale screen and on **Sell → Sales**, a **Print A4 invoice** button next to the receipt button. It shows a preview first, then prints on a normal office printer.
2. The thermal receipt keeps working as it does today. A shop can use both: the receipt at the counter and an A4 invoice for the customer who asks for one.
3. The invoice shows the store, the customer (name, address, phone, GSTIN), every line in a table, the tax broken down, the total in words, how it was paid, and a signature line.
4. For an electronics shop each device line shows its **serial or IMEI number** and the **warranty end date** under the product name. This is the use that started this request.
5. A bill that spans several pages repeats its column headings on each page and shows "Page 1 of 2".
6. A reprint says **DUPLICATE**. A voided sale says **VOIDED**. This is the same rule as the receipt.

A store that does not turn it on sees nothing new.

## 3. Decisions to make first

| #   | Decision                                                                                                                              | Recommendation                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **One printer or two?** Make A4 a third paper choice for the one printer, or add a second, separate "Invoice printer"                  | **Two.** A counter has a thermal printer; the A4 laser printer is a different machine. Two settings avoid switching the paper size each time. It also leaves the existing `printerconfig` setting untouched                  |
| D2  | **Which stores see it?** Electronics only, or every store                                                                              | **Every store, off by default.** Printing is core, not an electronics feature. A grocery store with a wholesale customer needs it too. It appears only after an administrator switches it on                                   |
| D3  | **Which documents?**                                                                                                                  | Phase A: the **sale invoice** only. Phase B: customer statement, return credit note, supplier documents                                                                                                                     |
| D4  | **Customer details on a reprint.** Read the customer's address and GSTIN now, or copy them onto the sale when it is made             | **Read them now in Phase A** (no database change). Copying them is Phase B (`A4-12`). Say so in the user guide: a reprint shows the customer's current address                                                              |
| D5  | **Wording of the invoice title and the legal lines** ("TAX INVOICE", "Bill of supply", place of supply, signature text)               | Needs a GST practitioner's review. Same open point as the HSN list in `RELEASE_1_2_TASKS.md`. Phase A builds with "TAX INVOICE" when the store has a GSTIN and "INVOICE" when it has none, and the wording stays easy to change |
| D6  | **Which release?**                                                                                                                    | Not Release 1.2. 1.2 is complete apart from release notes, demo data and the pilot. Make this **1.2.1**, or add it to 1.2 only if the pilot shop needs it before it goes live                                              |

## 4. Design

### 4.1 Settings (no database change)

- A new device setting, saved under its own key in `app_settings`: `invoiceprinterconfig`.
  - `enabled` (default off), `printerName`, `paperSize` (`A4` only now; the field is there so A5 can be added).
  - Also `autoPrintAfterCheckout`: `none` (default), or `invoice`.
- A new card **Manage → Settings → Invoice printer (A4)**, beside the receipt printer card, with **Test print**. Administrators only (`settings.edit`), and every change goes into the audit log as `printer.updated`, like the receipt printer.
- The receipt printer setting, its schema and its saved data are **not changed**. A store that upgrades keeps working with no step to take.

### 4.2 The invoice layout

A new pure module, `src/shared/invoiceA4.ts`, with no Electron code and no dependencies, like `receipt.ts`:

- `buildInvoiceA4(store, sale, customer, options)` returns a plain structured object (header, bill-to, rows, tax summary, totals, words, payments, footer, banners). It is tested without any HTML.
- `renderInvoiceA4Html(doc)` turns it into one HTML page with `@page { size: A4; margin: 12mm }`, a normal proportional font, a real table, `thead` that repeats on each page, rows that do not split across pages, and the total block kept together.
- Content, top to bottom:
  1. Store name, address, phone, email, GSTIN. Title: TAX INVOICE or INVOICE.
  2. Banners: **DUPLICATE / REPRINT** and **VOIDED**, large and clear.
  3. Invoice number, date and time (in the store's time zone), cashier.
  4. **Bill to:** customer name, address, phone, GSTIN. Walk-in sales say "Walk-in customer".
  5. Lines: number, description, HSN, quantity and unit, rate, discount, taxable amount, tax rate, tax amount, line total. Under a device line: `S/N …` or `IMEI …` (and the second IMEI), and `Warranty: 12 months, till 7 Dec 2027` or `No warranty`. This reuses the words from the receipt, so both documents say the same thing.
  6. **Tax summary** grouped by HSN and rate, with each component (CGST, SGST, IGST, CESS). The tax engine decides which components a sale has. The invoice only shows them.
  7. Totals: gross, discount, taxable, tax, round-off, **total payable**, and **the total in words** ("Rupees Forty-Two Thousand Five Hundred Only"), using lakh and crore for India.
  8. Payments and change, with the UPI line "Recorded (not verified)" as on the receipt, and any return refunds.
  9. The store's receipt footer, the return window, a warranty line for electronics, "Authorised signatory", and "This is a computer-generated invoice".
- Money stays in whole minor units. Quantities stay in thousandths. No floating-point maths in the invoice.
- A new helper for the amount in words, with tests for zero, paise, lakh and crore, and other currencies.

### 4.3 Printing

- Two new channels in `IpcContract`: `invoices:preview` and `invoices:print`. Same permissions as the receipt: `sale.view` or `sale.create`, and `sale.reprint` for a reprint (a cashier asks a manager, as today).
- `PrintingService` gets `previewInvoiceA4` and `printInvoiceA4`. It reads the sale, the store profile and the customer, builds the document and hands the HTML to the adapter.
- The printer adapter's `printHtml` gets a page size (`A4`). Electron's `webContents.print` takes `pageSize`; the margins stay in the CSS.
- **The sale is saved before anything prints.** A printer that is off, or missing, never changes the sale. The screen says "Sale is saved, but the invoice did not print" with **Try again**, as for the receipt.
- A reprint adds an audit entry (`sale.reprinted`, with `format: 'a4'`).

### 4.4 Screens

- The completed-sale dialog and the sale detail on **Sell → Sales** get **Print A4 invoice**. It is shown only when the invoice printer is switched on.
- The preview is a page-shaped frame (`iframe` with `srcDoc`), so the cashier sees the page before it prints.
- All of it works from the keyboard, like the rest of billing.

## 5. Tasks

### Phase A — the sale invoice on A4

| ID    | Task                                                                                                                                                                                 | Depends on   | Size |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ | ---- |
| A4-01 | Confirm D1 to D6 with the owner, and have a GST practitioner review the invoice title and legal lines. Write the answers into `docs/printing-and-hardware.md`                         | none         | S    |
| A4-02 | **Invoice printer setting.** Schema, repository (new key), `printers:get-invoice-config` and `printers:set-invoice-config`, the settings card with **Test print**, audit entry, tests | A4-01        | M    |
| A4-03 | **Amount in words** helper (lakh and crore, paise, other currencies) with tests                                                                                                       | none         | S    |
| A4-04 | **Invoice builder and HTML** in `src/shared/invoiceA4.ts`: all sections in §4.2, repeating headings, page numbers, tax summary by HSN, DUPLICATE and VOIDED banners, tests with 1, 12 and 120 lines | A4-03        | L    |
| A4-05 | **Printing service and adapter:** `invoices:preview` and `invoices:print`, customer lookup, page size passed to the adapter, permissions, reprint rule, audit, tests with the fake adapter | A4-02, A4-04 | M    |
| A4-06 | **Screens:** **Print A4 invoice** on the completed-sale dialog and on **Sell → Sales**, page preview, retry on failure, auto-print choice, keyboard tests                              | A4-05        | M    |
| A4-07 | **Electronics on A4:** serial or IMEI, second IMEI and warranty end date under each device line. Test with a bill of 12 phones that spans two pages, and with an exchange                | A4-04        | S    |
| A4-08 | **Failure and regression tests:** printer off, printer missing, sale unaffected; stores that never switch it on see no new button; backup and restore keep the setting; a 200-line invoice builds quickly | A4-06        | S    |
| A4-09 | **Documents:** `docs/printing-and-hardware.md`, the user guides (Release 1.1 and 1.2), `CHANGELOG.md`, remove "no A4 layout yet" from `docs/purchasing.md` §16 and `RELEASE_1_1_TASKS.md` | A4-08        | S    |
| A4-10 | **Pilot print test** on a real laser printer and an inkjet printer: margins, page breaks, a long bill, Indian-language store names, the rupee sign. Needs a real shop and a real printer, so it cannot be done on this machine | A4-09        | S    |

**Done when:** a shop can switch on an A4 invoice printer, print a bill with devices, serial numbers, warranty and tax detail, see "DUPLICATE" on a reprint, and a failed print never loses a sale. A4-10 is checked on real paper.

**Rough effort for Phase A:** about three weeks for one person. A4-02, A4-03 and A4-04 can run side by side.

### Phase B — later

| ID    | Task                                                                                                                 | Size |
| ----- | -------------------------------------------------------------------------------------------------------------------- | ---- |
| A4-11 | **Save as PDF** (Electron `printToPDF` and a save dialog), so a shop can email an invoice and its warranty            | M    |
| A4-12 | **Copy the customer's name, address and GSTIN onto the sale** when it is made, so a reprint always matches the first print. A small database migration, new columns that are empty for old sales | M    |
| A4-13 | **Return credit note** on A4 (the same layout, with the returned devices and their serial numbers)                    | M    |
| A4-14 | **Customer statement and supplier statement and voucher** on A4                                                       | M    |
| A4-15 | Store **logo** on the invoice (a new store setting and an image upload)                                               | M    |
| A4-16 | A5 and half-page sizes, and "Original / Duplicate / Triplicate" copies                                                | S    |

## 6. Risks and things to check

- **Printing to the "System default" printer.** `electronPrinterAdapter.printHtml` returns quietly, without printing, when no printer name is chosen, and the job still reports success. For a receipt this may be acceptable on a test computer, but an A4 invoice must not do it. Plan: for the invoice, refuse with a clear message ("Choose the invoice printer first") if no printer is set. Check the receipt behaviour on a real Windows computer during A4-10 and, if it is a real problem, fix it as its own change.
- **Tax wording.** An invoice is a legal paper. The layout and wording need a GST practitioner's review (A4-01) before a shop relies on it. StorePro shows what the tax engine worked out. It must never invent a tax part of its own.
- **Reprints and edited customers.** Until A4-12, a reprint shows the customer's current address and GSTIN, not the ones at the time of sale. The user guide says so.
- **Page breaks differ between printers.** Silent printing from a hidden window can ignore a driver's own margins. A4-10 on real paper is the only way to be sure. Do not call the feature finished before it.
- **Preview in a frame.** Check that the app's content security rules allow an `iframe` with `srcDoc`. If not, show the preview as an image or in a plain new window.
- **No change for others.** A4 is off by default, adds no database migration in Phase A and does not touch `printerconfig`. A test in A4-08 proves a store that never uses it sees nothing different.

## 7. Not in this plan

E-invoicing (IRN and QR code from the GST portal), e-way bills, a store logo (A4-15), invoice number series per branch, and sending an invoice by email or WhatsApp. These need their own decisions.
