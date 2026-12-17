# Invoice and printing gaps in StorePro 1.3.0

17 December 2026 · [Vyapar research](vyapar-invoice-printing.md) · [Delivery plan](planning/VYAPAR_INVOICE_PRINTING_GAP_PLAN.md)

**The quickest improvement is to let a thermal-only shop save an invoice PDF from Share.** The service already supports this. The Share dialog requires office printing to be enabled and a printer selected. Existing tests explicitly cover the two different behaviors.

## Baseline and verification

Pulled `docs/vyapar` with fast-forward only, fetched GitHub main and used [c961f14](https://github.com/gowtham0210/storepro_erp/commit/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0) for the product comparison. The documentation branch predates several label and invoice changes.

Ran Vitest 5.0.5 on a temporary archive of that commit. **238 tests passed across 14 files.** The older workspace lacked QR and spreadsheet dependencies. The final run used main's locked production dependencies installed with lifecycle scripts disabled in the temporary folder, plus the workspace development tools. The temporary archive was removed.

Coverage included the main printing directory, shared A4 extras, invoice, receipt and label-sheet tests, plus renderer suites for A4 invoice screens, labels and sharing. Renderer tests logged undefined query-data warnings for invoice series, price resolution, sale profit and linked documents. These warnings limit confidence in those surrounding screen states. The run exercised test adapters and simulated screens. It did not verify physical printers, real message delivery or a live Vyapar session.

## What already works and what is missing

| Workflow | StorePro at c961f14 | Remaining opportunity |
|---|---|---|
| Office invoices | A4 and A5, printer selection, automatic checkout printing, office-printer-only mode, preview and PDF | Offer named layouts and more control over column visibility, order and widths. |
| Branding | Store logo, document headings, terms by document type, signature and UPI QR | Preview all settings together. Decide whether a historical copy should retain its original branding. |
| Copies and reprints | One to three copies of a new invoice. Multiple copies carry recipient labels. Reprint and PDF paths generate one copy. Reprints require permission and successful reprints are audited. | Show progress and recovery when only some copies reach the printer. |
| Thermal receipts | 58 mm with 32 columns or 80 mm with 48 columns. Driver and ESC/POS paths, cash change and drawer handling. | Validate other widths, custom text density, language support and cutting against actual devices before expanding settings. |
| Barcode labels | Code 128, four roll sizes and two A4 sheets, single or multiple products, starting position, field toggles and narrow-bar warnings | Custom dimensions, saved designs and explicit batch or serial selection need further work. |
| Distribution | Save PDF and open WhatsApp or email with prepared text. The user attaches the file and sends it. | Remove the printer dependency for supported PDFs. No equivalent multi-invoice Print Center was found in the reviewed paths. |

The two systems both contain a limit of 500 in different workflows. StorePro caps the number of labels per print request. Vyapar's Print Center checks the number of selected transactions. These quantities should be tested separately.

## Evidence for the PDF mismatch

| Path under `src/` | Behavior |
|---|---|
| `main/printing/printingService.ts`, `printA4Html` | Physical printer checks run when PDF output is false. PDF output calls the save adapter and treats cancellation as unsaved. |
| `main/printing/invoicePrint.test.ts` near 681 | With Electronics and A4 printing disabled, a sale invoice PDF saves through the test adapter. No printer job is sent. |
| `renderer/src/printing/invoiceA4.tsx`, `useInvoicePrinting` | An off switch or null printer name produces a disabled state. |
| `renderer/src/share/ShareDialog.tsx` near 128 | The PDF button uses that disabled state. The screen directs users to enable A4. |
| `renderer/src/share/share.test.tsx` near 133 | With A4 off, the test expects PDF saving disabled and opening WhatsApp enabled. |

This is a difference between product surfaces. Both behaviors match their tests. Review the intended product rule before changing the renderer expectation. Other document types may have different requirements.

## Additional findings

**Partial print jobs.** In `main/printing/printingService.ts`, `printInvoiceA4` submits each labelled copy in sequence. A later exception can occur after an earlier copy was submitted. The adapter failure test preserves the sale, but a general failure test does not establish safe recovery from a second-copy jam. Test this separately.

**Reprint appearance.** The output path reads the current logo and signature image. An invoice regenerated after branding changes can look different from a saved original. This is a presentation concern. No change to posted sale amounts was established.

**Label geometry.** `shared/labelSheet.ts` declares 50 × 30, 50 × 25, 38 × 25 and 100 × 50 mm rolls, plus 24- and 65-position A4 sheets. Tests exercise pagination, escaped text, barcode encoding and a warning below 0.19 mm bar width. Actual scan reliability depends on print scale and hardware.

## Related code

- `renderer/src/printing/PrintingSettings.tsx` contains printer configuration, logo, document headings, terms and signature controls.
- `shared/invoiceA4.ts` defines copy labels and the invoice HTML. `shared/a4Extras.ts` applies extra content and generates the UPI payment URI.
- `shared/receipt.ts` and `main/printing/electronPrinterAdapter.ts` cover receipt layout and output. The receipt service suppresses the drawer pulse on reprint.
- `renderer/src/printing/PrintLabelsDialog.tsx` and `shared/labelSheet.test.ts` cover label selection, layout and preview checks.
