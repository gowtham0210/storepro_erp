# Vyapar invoice and printing workflows

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-invoice-printing-gap.md) · [Delivery plan](planning/VYAPAR_INVOICE_PRINTING_GAP_PLAN.md)

**Invoice layout, printer configuration and document distribution are separate workflows.** A shop can adjust the item table, choose a paper or thermal output path and work with a selection of existing transactions in Print Center. Barcode labels have their own design and quantity controls.

## Regular invoices and branding

The settings bundle contains regular and thermal printer defaults, paper size, portrait and landscape choices, company logo, firm signature, signature text and a bank selection for printed invoices. The preview code contains A4 and A5 landscape page rules and two landscape theme entries. These are observed options in a particular build. Firm, region and edition may affect what a user can select.

The item table editor exposes drag-to-reorder, editable headings, visibility, width adjustment, preview and reset. It checks for changes to order, names and visibility. For custom item fields it stores a print-enabled flag and converts a resized column width to a ratio by dividing by 75 and rounding to two decimal places. This describes the saved configuration, not a physical measurement in millimetres.

| Column family | Examples observed in the editor |
|---|---|
| Identification | Serial index, item name, item code and HSN |
| Product details | Batch, manufacturing date, expiry, size and MRP |
| Quantity and price | Quantity, unit, price per unit, discount and final price |
| Amounts | Taxable value, tax amount, additional cess and total |
| Shop-specific details | Additional item fields with their own visibility and width settings |

The editor is evidence of structured customization. A free-form design canvas, unlimited custom fields and all combinations of columns on all themes remain unverified.

## Thermal receipts

The text-layout branch sets the following character budgets. Other rendering modes may use different measurements.

| Paper setting | Characters per line in the traced branch |
|---|---:|
| 2 inch, small text | 42 |
| 2 inch, medium text | 32 |
| 3 inch | 48 |
| 4 inch | 64 |
| Custom | Configured character count |

The thermal bundle references six theme identifiers, text printing, local-language printing, label printing and image resizing. In the text-buffer path the copy handler appends the original buffer until it reaches the configured count. The cut handler emits a feed-and-cut command when automatic cutting is enabled. Extra footer lines and QR sizing have separate settings. These code branches do not establish hardware compatibility or the sequence of cuts between copies.

**Practical test.** Use one invoice with a long product name, a regional-language description, discounts, fractional quantities and a QR code. Check wrapping, legibility, scan success and where the paper is cut on each printer. A preview alone cannot establish those results.

## Print Center and sharing

1. Select transactions. The grid supports multi-selection and filtered selection. The code checks for an empty selection and exposes party filtering.
2. Preview the selection. The transaction limit constant is 500 and the observed handlers reject larger selections. This limit applies to the selected transaction workflow, independently of label counts.
3. Choose an output. The bundle includes actions for opening, printing and saving a PDF, saving separate PDFs, email and sharing. The WhatsApp path checks generated file size and asks the user to reduce the selection on failure.
4. Verify the recipient and files. The presence of a sharing action does not establish successful delivery, server retention or safe separation of customers in a mixed selection.

The file-size check uses a constant of 100. Its unit was not established, so it should not be implemented as a byte or megabyte limit without checking the helper. The selection and file-size limits are independent.

## Barcode labels

The generator exposes A4 sheet previews, label printer settings, saved designs and custom dimensions. Its controls include item, batch and serial selection and a requested quantity per item. A compact-layout branch considers both label height and width when choosing a text limit.

For large selections one preview branch limits the number shown per item and caps total preview labels. The full branch bypasses those preview bounds. A sample preview can therefore contain fewer labels than requested. Verify the output count independently with multiple items, partial sheets and mixed quantities.

## Evidence and limits

The installed `Vyaparapp/resources/app.asar` SHA-256 was rechecked as `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`. REA MCP 6.8.0 analyzed six selected JavaScript bundles. Evidence ID `ev_99a403c7c3ba128ec78d0c017d45837deab27dd543307165758d048f3e710d1a`. The analysis capped semantic nodes at 3,000 and unknowns at 300. Temporary copies were removed.

A separate local static pass resolved escaped strings and rotated string tables to trace the branches below. The settings bundle was examined in addition to the six REA inputs.

| Archive filename fragment | Evidence to locate |
|---|---|
| `Settings_Settings_jsx` | Landscape theme entries, preview page sizes, firm logo and signature, invoice printing bank ID |
| `Settings_ItemTableCustomization` | `onColWidthChange`, `printColWidthRatio`, `resetItemTableColumns` |
| `ThermalPrinterJSON_js` | `NO_OF_CHARS`, `handleNumberOfCopiesPrinting`, `handleAutoPaperCut` |
| `PrintCenterContainer_index` | `MAX_TXN_TO_PRINT`, `getSelectedRows`, `checkFileSize` |
| `barcode-generator_index` | `saveLabelDesign`, `TOTAL_PREVIEW_LABELS_THRESHOLD`, `MAX_LABELS_PER_ITEM_WHEN_THRESHOLD_EXCEEDS` |
| `WhatsAppBulkShare_WhatsAppBulkShare`, `sale-invoice_index` | Additional REA inputs for sharing and invoice entry points |

No Vyapar scripts were executed. No shop documents were opened, printed or sent. Verify persisted layout changes after restart, exact theme availability, multipage output, recipient isolation and physical printer behavior in a disposable company.
