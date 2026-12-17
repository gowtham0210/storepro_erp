# Printing, Hardware & Grocery Extensions (M13, M21, M24)

How StorePro formats and prints receipts, detects hardware barcode scanners, communicates with thermal printers and cash drawers, and handles grocery variable-weight barcodes and shelf/pack price labels.

---

## 1. Receipt Template Engine & Thermal Layouts (`M13-02`, `M13-03`, `M13-05`)

`src/shared/receipt.ts` is a pure, dependency-free template engine shared by the main and renderer processes:

- **Paper widths (`RECEIPT_WIDTH_COLS`):**
  - **58 mm thermal roll:** `32` monospace character columns (`8.5 pt` font in HTML print view).
  - **80 mm thermal roll:** `48` monospace character columns (`9.5 pt` font in HTML print view).
- **Document sections (`buildReceiptDocument`):**
  1. **Store header:** uppercase store name, address lines, phone, email, `GSTIN` / `Tax ID`, and optional custom receipt header.
  2. **Status banners:**
     - Nothing extra on a reprint (`isReprint === true`): a reprinted bill looks like the original (`M13-05`). A reprinted return receipt still prints `*** DUPLICATE / REPRINT ***`.
     - `*** VOIDED INVOICE ***` between `=` double rules whenever `sale.voidInfo !== null`.
  3. **Invoice metadata:** invoice number (`INV000001`), timestamp formatted in the store's IANA time zone (`formatStoreTime`), cashier name, and optional customer name.
  4. **Itemized lines:** description, optional `[HSN:xxxx]`, formatted quantity with unit (`1.25 kg`), unit rate, line discount if any, and line total.
  5. **Totals & tax summary:** item count and gross total, total discount, taxable amount, per-component tax breakdown (`CGST`, `SGST`, `CESS`, or `TAX` with `(incl.)` tag when tax-inclusive), round-off, and `TOTAL PAYABLE`.
  6. **Payments & change:** each recorded payment method, reference, UPI `Recorded (not verified)` notice (`M12-03`), cash tendered, change returned, and any linked return refunds (`M12-04`).
  7. **Receipt footer:** optional custom receipt footer from store settings.
- **HTML rendering (`renderReceiptHtml`):** produces a self-contained HTML document with `@page { size: 58mm auto }` or `@page { size: 80mm auto }` for crisp printing through Windows printer drivers.

---

### 1.1 Supplier payment voucher and statement (`M15-18`)

`src/shared/supplierDocuments.ts` builds two more documents on the same engine, for the same 58 mm and 80 mm rolls, printed by driver or ESC/POS like any receipt (`PrintingService.printDocument`):

- **Payment voucher:** store header, `*** PAYMENT VOUCHER ***`, voucher number and date, who was paid and how, the amount, the bills it settles and what stays on account, and a line for the supplier to sign. A reversed payment prints `*** REVERSED - NOT PAID ***` with the reason.
- **Supplier statement:** the supplier, the period, the balance brought forward, each entry with the balance after it, the period's totals and the closing balance (`WE OWE`, or `ADVANCE WITH SUPPLIER`).

The store's customer receipt header and footer are left off both. Electronics stores can also print both on A4 (`A4-10`, below); see `docs/purchasing.md` §16 and [`docs/planning/A4_INVOICE_PLAN.md`](planning/A4_INVOICE_PLAN.md).

---

## 2. Checkout Printing, Non-Fatal Failure & Reprints (`M13-04`, `M13-05`)

- **Post-checkout printing (`M13-04`):**
  - Checkout (`sales:checkout`) commits the sale atomically to SQLite _before_ any print job is dispatched.
  - In `CompletedSaleDialog`, the cashier sees a collapsible receipt preview (`receipts:preview`) and a **Print receipt** button (`receipts:print`).
  - When **Automatically print receipt after checkout** (`autoPrintReceipt`) is enabled in **Manage → Settings**, the receipt is sent to the printer automatically as soon as the dialog opens.
  - If the printer is offline, unplugged, or errors out, the saved sale is **unaffected**: the dialog shows a warning banner (_"Sale is saved, but receipt printing failed"_) with a **Retry print** button.
- **Reprinting past invoices (`M13-05`):**
  - On **Sell → Sales**, opening an invoice shows a **Reprint receipt** button.
  - Calling `receipts:print` with `isReprint: true` requires the `sale.reprint` permission. Cashiers without `sale.reprint` are prompted for a one-time manager approval (`M06-05`).
  - Every reprint records a `sale.reprinted` entry in `audit_logs` (including `approved_by_user_id` when manager-approved). The printed bill looks like the original.

---

## 3. Hardware Integration (`M21-01` to `M21-05`)

### 3.1 Keyboard-Wedge Barcode Scanner Detection (`M21-01`)

`ScannerBurstDetector` (`src/shared/scanner.ts`) distinguishes rapid hardware keyboard-wedge scanner bursts from human typing:

- **Inter-key threshold:** `maxInterKeyMs = 45` ms between consecutive printable ASCII characters (`0x20`–`0x7e`).
- **Total burst duration:** `maxTotalBurstMs = 600` ms across the entire scan.
- **Minimum length & terminators:** at least `minLength = 4` characters terminated by `Enter` or `Tab`.
- **Global POS capture (`BillingPage.tsx`):** while on the Billing screen with no modal dialog open, a window `keydown` listener feeds non-input keystrokes into `ScannerBurstDetector`. Even if focus is on a button or table row rather than the barcode input box, scanning an item immediately adds it to the bill.

### 3.2 Windows Printer Discovery, Silent Driver Printing & ESC/POS (`M21-02`, `M21-03`, `M21-04`)

- **Discovery (`printers:list`):** queries Electron's `webContents.getPrintersAsync()` (falling back to `System Default Printer` when no OS printers are installed).
- **Device-local settings (`PrinterRepository`):** stored in `app_settings` (`setting_key = 'printerconfig'`):
  - `printerName`: selected OS printer name or `null` (system default).
  - `paperWidthMm`: `58` or `80`.
  - `printMode`: `'driver'` (Windows GDI/XPS driver via silent hidden `BrowserWindow.webContents.print({ silent: true, deviceName })`) or `'escpos'` (raw ESC/POS byte stream).
  - `autoPrintReceipt`: boolean.
  - `openCashDrawer`: boolean.
- **ESC/POS encoder (`src/shared/escpos.ts`, `M21-04`):**
  - Generates standard ESC/POS command sequences: `ESC @` (`0x1b 0x40`) init, optional `ESC p 0 25 250` (`0x1b 0x70 0x00 0x19 0xfa`) RJ-11 cash-drawer kick pulse on cash sales, bold emphasis (`ESC E`) on store title/banners/total, ASCII-safe line conversion (`₹` → `Rs.`), line feeds, and `GS V 66 3` (`0x1d 0x56 0x42 0x03`) partial paper cut.
- **Settings UI (`PrintingSettings.tsx`, `M21-03`):** under **Manage → Settings → Receipt printer**, administrators can choose the printer, paper width, print mode, auto-print and cash-drawer options, and click **Test print** (`printers:test-print`).

### 3.2a Invoice printer for A4 paper (`A4-02`)

Electronics stores can add a second, separate printer for A4 paper. The plan is in [`docs/planning/A4_INVOICE_PLAN.md`](planning/A4_INVOICE_PLAN.md). The setting, the test page, the sale invoice and the sale screens exist so far; the other documents come later.

- **Where:** **Manage → Settings → Invoice printer (A4)**, shown in every store (`A4-18`): a grocery store with wholesale customers can switch it on too. Administrators change it (`settings.edit`); anyone signed in can read it.
- **Saved as:** a device setting in `app_settings` under the key `invoiceprinterconfig`. The receipt printer setting (`printerconfig`) is not touched, and there is no database migration.
- **Fields (`InvoicePrinterConfig`):**
  - `enabled`: switches A4 invoices on. It cannot be switched on without a chosen printer.
  - `printerName`: the printer for A4 paper. There is no "system default" for A4.
  - `paperSize`: `A4`, or `A5` (`A4-17`): A5 means half a sheet printed sideways (A5 landscape, 210 × 148 mm), so every column keeps its width.
  - `copies` (optional, `1` to `3`, `A4-17`): how many copies of a **new** sale invoice print. Two copies are marked `ORIGINAL FOR RECIPIENT` and `DUPLICATE FOR SUPPLIER`; three are `ORIGINAL FOR RECIPIENT`, `DUPLICATE FOR TRANSPORTER` and `TRIPLICATE FOR SUPPLIER` (`invoiceCopyLabels()` in `src/shared/invoiceA4.ts`). A reprint and a PDF are one page with no copy label. A GST practitioner should confirm the words (`A4-01`).
  - `onlyPrinter`: this is the shop's only printer. It needs `enabled`. Every bill and slip then prints on A4, the thermal receipt buttons are hidden, and the cash drawer does not open.
  - `autoPrintAfterCheckout`: `none` or `invoice`. It is always `invoice` while `onlyPrinter` is on.
- **Test page:** **Test invoice print** (`printers:test-invoice-print`) prints an A4 page with a frame at the margins and a 10 cm ruler, on the saved printer. It refuses with "Choose the invoice printer first" when none is saved, and it works before A4 invoices are switched on.
- **Channels:** `printers:get-invoice-config`, `printers:set-invoice-config`, `printers:test-invoice-print`, `invoices:preview` and `invoices:print`. All need the Electronics module.
- **The invoice (`A4-04`, `A4-05`):** `invoices:preview` returns the A4 page as HTML (`src/shared/invoiceA4.ts`). `invoices:print` sends it to the invoice printer with `pageSize: 'A4'`. Both take the same input as a receipt, and need `sale.view` or `sale.create`. A reprint (`isReprint`) needs `sale.reprint` (a cashier asks a manager, as for a receipt), looks like the original and is audited as `sale.reprinted` with `format: 'a4'`.
- **What it reads:** the sale and its devices, the store profile, the buyer's name, address, phone and GSTIN as they were **when the sale was made** (kept in `sale_customer_details`, `A4-15`, so a reprint matches the first print; a sale made before Release 1.2.1 has none kept and shows the customer's current details), and the return window from the return policy.
- **When it refuses:** A4 invoices are switched off ("A4 invoices are switched off. Turn them on in Settings, under Invoice printer (A4)."; a store with the Electronics module keeps its earlier behaviour and is never refused for this reason), or no printer is chosen ("Choose the invoice printer first"). A printer that fails changes nothing: the sale is already saved, and a failed reprint is not audited.
- **Which format bills use (`PrintingService.resolveBillFormat()`):** `a4` only while A4 invoices are on and **This is my only printer** is on, in any store; otherwise `receipt`. A store that never switches A4 on sees no change. `printA4Html()` prints any A4 page on the invoice printer, for the return credit note and the statements (`A4-08` to `A4-10`).
- **Screens (`A4-06`):** `useInvoicePrinting()` (`src/renderer/src/printing/invoiceA4.tsx`) reads the setting in every store. The completed-sale dialog shows **Print A4 invoice** (and a retry on failure, and an auto-print when `autoPrintAfterCheckout` is `invoice`); the sale detail on **Sell → Sales** shows **Reprint A4 invoice** with the manager-approval step. In **only printer** mode the receipt button, receipt preview and receipt auto-print are removed and the one button says **Print** or **Reprint**. The preview (`InvoicePagePreview`) is drawn from `InvoicePreview.document`, because the app's security rules allow no frames.
- **Exchanges (`A4-07`):** the replacement bill of an exchange shows `Credit: goods returned (CN…)` and only the difference as `Paid`. The service finds the credit note through the optional `exchanges` and `returns` dependencies and passes `exchangeCredit` to `buildInvoiceA4`. The credit is never more than the bill's own payments, and store-credit payments are left alone.
- **Return credit note (`A4-08`):** `returns:preview-credit-note` and `returns:print-credit-note` (Electronics only; input is exactly one of `saleReturnId` or `noInvoiceReturnId`, plus `isReprint` and `overrideId`). `ReturnService` decides original or duplicate, checks `sale.view` or `sale.reprint` and writes the audit entry (`return.printed` or `return.reprinted`, with `format: 'a4'`); `PrintingService.buildCreditNoteA4()` reads the customer's current address, the devices that came back and the approving manager, and `printA4Html()` prints it. The page is `src/shared/creditNoteA4.ts` and shares its page rules with the invoice. The tax is shown by component and rate, not by HSN.
- **Customer statement (`A4-09`):** `customers:print-statement-a4` (Electronics only; same input as the receipt statement: `customerId`, optional `from` and `to`; needs `customer.view`). `CreditService.printStatementA4()` builds the page from `src/shared/customerStatementA4.ts`: the customer's current name, address, phone and GSTIN, the period, the brought-forward balance, every entry with the running balance, the closing balance, and a **Devices bought** table (name, serial or IMEI, invoice, warranty end; a returned device is marked). The page repeats its heading and shows page numbers on each sheet. With **This is my only printer** on, the thermal statement button is hidden and one **Print statement** button prints on A4. The statement's footer text is now escaped so a customer name containing `<` cannot break the page.
- **Supplier voucher and statement (`A4-10`):** `suppliers:print-payment-voucher-a4` (`supplierPaymentId`) and `suppliers:print-statement-a4` (`supplierId`, optional `from` and `to`), Electronics only, `supplier.view`. `SupplierAccountService` builds the pages from `src/shared/supplierA4.ts` with the supplier's current address and GSTIN and prints them with `printA4Html()`. Each A4 voucher print is audited as `supplier.voucher_printed` with `format: 'a4'`; statements leave no audit entry, as on the receipt printer. With **This is my only printer** on, the Pay dialog prints its voucher on A4.
- **Customer repayment receipt on A4:** `customers:print-repayment-receipt-a4` (`customerReceiptId`), Electronics only, `customer.view`. `CreditService.printRepaymentReceiptA4()` builds the page from `src/shared/customerReceiptA4.ts` (headed PAYMENT RECEIVED and Not a tax invoice, with the customer's current address and GSTIN, the invoices it settles, the amount in words and the balance now) and prints it with `printA4Html()`. Each print is audited as `credit.repayment_receipt_printed` with `format: 'a4'`. With **This is my only printer** on, the receipt printed after **Collect payment** goes to A4.
- **Save as PDF (`A4-14`):** every A4 print channel (`invoices:print`, `returns:print-credit-note`, `customers:print-statement-a4`, `customers:print-repayment-receipt-a4`, `suppliers:print-payment-voucher-a4`, `suppliers:print-statement-a4`) accepts `pdf: true`. The page is built exactly as for the printer, then `PrinterAdapter.savePdf()` (Electron: a save dialog, then `printToPDF` with A4 and the page's own `@page` rules) writes it to the file the person chooses. It still needs A4 invoices switched on (or the Electronics module on), but not the printer to be reachable. The result has `printerName: 'Save as PDF'` and `savedTo` (the path, or null when the person closed the window, in which case `printed` is false and nothing is audited). A saved invoice or credit note is a copy: the reprint rules apply (`sale.reprint`, manager approval, and the DUPLICATE banner on a credit note only) and the audit entry carries `output: 'pdf'`. `pdfFileName()` makes the suggested file name safe for every operating system.
- **Audit:** a change is recorded as `printer.updated`, like the receipt printer.
- **Store logo (`A4-16`):** `invoices:get-logo` (any signed-in user) and `invoices:set-logo` (`settings.edit`), Electronics only. The logo is a PNG or JPEG data URL under 150 KB (`isStoreLogoDataUrl()` in `src/shared/a4Page.ts` checks the type, the size and that it is plain base64), saved in `app_settings` as `storelogo`, so a backup and a restore keep it. `printA4Html()` adds it above the first `store-name` block with `withStoreLogo()`, so every A4 document, a PDF and a reprint carry it; it is at most 55 × 20 mm (14 mm high on A5). The on-screen preview does not draw it. A change is audited as `printer.updated` with `a4Logo` (`none` to `set`, `set` to `replaced`, or `removed`); the picture is never written to the log.
- **Page size:** `PrinterAdapter.printHtml` takes an optional `pageSize` (`'A4'` or `'A5'`). For A5 the Electron adapter prints with `landscape: true`; `savePdf` takes the same `paperSize`. Every page is written for A4, and `PrintingService.printA4Html()` fits it to the saved paper with `forPaperSize()` (`src/shared/a4Page.ts`), which changes only the `@page` rule to `size: A5 landscape`. The page rules are in `src/shared/a4Page.ts`.

### 3.3 Supported-Device Matrix (`M21-05`)

| Device Category                    | Supported Interface / Protocol                                                       | Tested / Reference Models                                                                                  | Paper / Format                                          | Notes                                                                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1D / 2D Barcode Scanners**       | USB HID Keyboard Wedge (plug-and-play, no driver required)                           | Honeywell Voyager 1200g / 1470g, Zebra DS2208 / LS2208, TVS BS-i101G / BS-C101, Datalogic QuickScan QD2430 | EAN-13, EAN-8, UPC-A, Code-128, QR                      | Configure scanner suffix to `Enter` (`CR`) or `Tab`. Captured whether barcode input is focused or not (`M21-01`).                                                                            |
| **80 mm Thermal Receipt Printers** | Windows Print Spooler (`driver` mode) or ESC/POS (`escpos` mode) over USB / Ethernet | Epson TM-T82 / TM-T88, TVS RP-3200 / RP-3230, Citizen CT-S310II, Rugtek RP80, Bixolon SRP-330II            | 79.5 ± 0.5 mm roll (`48` columns)                       | Supports RJ-11 cash-drawer kick (`ESC p 0 25 250`) and auto-cutter (`GS V 66 3`).                                                                                                            |
| **58 mm Thermal Receipt Printers** | Windows Print Spooler (`driver` mode) or ESC/POS (`escpos` mode) over USB            | TVS RP-45 Shoppe, Epson TM-P20, Rugtek RP58, Xprinter XP-58IIH                                             | 57.5 ± 0.5 mm roll (`32` columns)                       | Compact 32-column layout wraps long item descriptions cleanly.                                                                                                                               |
| **Cash Drawers**                   | RJ-11 / RJ-12 24V solenoid connected to receipt printer DK port                      | TVS Cash Drawer, Posiflex CR-4000, Rugtek CD-410                                                           | Pulse via thermal printer                               | Triggered on cash sales when `openCashDrawer` and `escpos` mode are enabled.                                                                                                                 |
| **Barcode Label Printers**         | Windows Print Spooler (`driver` mode)                                                | TSC TE244 / TTP-244 Pro, Zebra ZD220 / ZD230, TVS LP-46 Neo                                                | 50 × 30, 50 × 25, 38 × 25 or 100 × 50 mm die-cut labels | Prints Code-128B vector SVG barcodes, MRP, selling price, and optional packed date (`M24-03`).                                                                                               |
| **Label-Printing Weighing Scales** | Offline EAN-13 barcode label (`M24-02`)                                              | Essae DS-215 / Teraoka, Sansui, Phoenix, CAS CL-5200                                                       | 13-digit EAN-13 (`20`/`21` prefix)                      | Scale prints weight-embedded (`20`) or price-embedded (`21`) EAN-13 labels scanned at POS. Direct serial/USB live weight streaming (`M24-04`) is deferred pending PRD §15 hardware decision. |

---

## 4. Grocery / Retail Extensions (`M24-01`, `M24-02`, `M24-03`)

1. **Fractional quantities (`M24-01`):** units marked `allowsFraction = true` (`kg`, `g`, `l`, `ml`) accept up to 3 decimal places (`0.001` precision stored in integer milli-units).
2. **Variable-weight & embedded-price EAN-13 scale barcodes (`M24-02`):**
   - Format: `PP IIIII VVVVV C` (13 digits with valid EAN-13 modulo-10 check digit `C`).
   - Configurable 2-digit prefixes under **Manage → Settings → Scale barcodes (Grocery)** (`grocery:get-weigh-barcode`, `grocery:set-weigh-barcode`):
     - **Weight prefix (default `20`):** `IIIII` resolves the product variant (by 5-digit code, `ITEM-00007` SKU, or variant ID for fractional items) and `VVVVV` is the weight in grams / milli-units (e.g. `01250` → `1.25 kg`).
     - **Price prefix (default `21`):** `VVVVV` is the total price in minor units / paise; StorePro divides by the variant's `sellingPriceMinor` to populate `scannedQuantityMilli` automatically.
3. **Price and barcode labels (`M24-03`, inventory Phase 2):** for every shop, with or without the Grocery module.
   - **Where:** **Print label** on a pack size in the product window, and **Print labels** on a posted goods receipt (`labelsForReceipt`: one label for
     each whole unit received, one for an item sold in fractions). Both open `PrintLabelsDialog.tsx`.
   - **Settings → Label printer** (`printers:get-label-config`, `printers:set-label-config`, kept in `app_settings`): printer, size and fields. No label
     printer chosen: the receipt printer is used. Neither chosen: `labels:print` is refused with `CONFLICT`.
   - **Layouts** (`src/shared/labelSheet.ts`): rolls of 50 × 30, 50 × 25, 38 × 25 and 100 × 50 mm, one label a page; A4 sheets of 24 (63.5 × 33.9 mm) and
     65 (38.1 × 21.2 mm), with `startAt` for a part-used sheet. At most 500 labels in one job. Print A4 sheets at 100% size, with no "fit to page".
   - **Barcodes** (`src/shared/label.ts`): Code-128, Set C for digits and Set B for the rest. The window warns when the bars would be thinner than
     0.19 mm, because such a code scans badly. The text gives way before the barcode does.
   - **Checked** by reading the codes back from the finished pages at 203 dpi (rolls) and 300 dpi (sheets), all sizes. Not yet checked on a real label printer.
