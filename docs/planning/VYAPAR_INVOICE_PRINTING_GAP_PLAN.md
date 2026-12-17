# Invoice and printing delivery plan

17 December 2026 · Proposed work against StorePro main at `c961f14`

[Vyapar evidence](../vyapar-invoice-printing.md) · [StorePro comparison](../vyapar-invoice-printing-gap.md)

**First release goal** — A shop with only a thermal printer can save and share a branded invoice PDF. A shop with an office printer can adjust the invoice table without changing a completed sale.

## 1. Separate PDF export from printer setup · P1

Start in `ShareDialog.tsx` and `useInvoicePrinting`. Split the ability to export a document from the availability of physical printing. Check each document handler individually, starting with sale invoices. Leave other document types on their existing path until verified.

- Keep permission checks and reprint auditing in the main process. Preserve the enabled switch and selected printer requirement for physical jobs.
- Show Save PDF for authorized sale invoices even with A4 off or no selected device. Keep a clear message when the PDF adapter is unavailable.
- Retain the current manual attachment step. Do not report delivery when only a messaging window has opened. Cancelling the save dialog must leave the attachment step incomplete.
- Update the renderer test that currently expects a disabled button. Retain the service test for saving with A4 off.

**Acceptance** — With A4 disabled, no selected printer and Electronics disabled, save one invoice PDF and make zero physical print calls. Repeat with A4 enabled but no printer selected. Test denied access, save cancellation, unavailable adapter and an authorized reprint. No sale, stock or payment record changes.

## 2. Add structured invoice layouts · P1

Build on the current invoice document and HTML renderer. Keep the existing default layout for upgraded stores. Start with two proposed presets, standard and compact. Support headings, optional field visibility, ordering and relative widths. Use a fixed allowlist of fields with escaped text. Do not store executable markup in layout settings.

1. Render a preview using the same document and formatting functions used by the PDF and printer. Use sample data for setup.
2. Provide keyboard controls alongside drag-and-drop. Warn about overflow and provide reset, cancel and save.
3. Protect item identity, quantity, payable total and fields required by the selected invoice type. Preserve stored financial values and rounding across every preset.
4. Version saved layouts and retain the version used for a completed invoice if historical reproduction is required. Distinguish a reprint with current branding from a retained original.

**Acceptance** — Compare A4 and A5 with a long store name, regional-language text, 60 items, discounts, mixed taxes, serial numbers and a QR code. No clipped totals, duplicated lines or orphaned headings. Preview, PDF and print agree on amounts. Reset reproduces the current default. Printing two or three copies preserves recipient labels and PDF export still produces one copy.

## 3. Batch printing and PDF export · P1

Add explicit selection of existing invoices with a preview of the count, document numbers and customers. Offer combined output for internal use and separate files for distribution. Keep selection independent of screen pagination. Choose a batch limit from measured memory usage and job duration.

- Validate access for every document before rendering. Block mixed-customer sharing and require recipient review. Keep external sending manual.
- Use collision-safe filenames and report each successful, failed, cancelled or uncertain job. Acknowledge printer acceptance separately from confirmed physical output.
- If a copy fails midway, show which copies were already submitted. Retry only failed entries after operator review. Never repeat checkout or pulse the drawer on a reprint.

**Acceptance** — Select three invoices across two customers. Produce three separate files and one internal combined PDF. Reject a single-recipient share of the mixed selection. Simulate a printer failure on copy two, a cancelled save and a repeated request. Trace each attempt without duplicating an acknowledged copy.

## 4. Thermal profiles and label customization · P2

Retain the 58 and 80 mm defaults. Pilot custom character counts and wider rolls only on requested hardware. Record supported width, font mode, encoding and cut capability per printer. Include a test slip with long names, digits, regional text, a QR code and sample totals.

For labels, preserve existing roll and A4 presets, start position, count limits and narrow-bar warnings. Add custom geometry with validation for margins, gaps and printable area. Distinguish product barcode, batch and device serial. Each unique identifier must resolve to the intended record. Show the total requested count even when previewing a sample.

**Acceptance** — Print one partially used sheet and one roll with mixed quantities. Scan first, middle and last labels. Verify counts, page breaks, physical alignment and barcode readability. An unsupported cutter or glyph must produce a clear warning or a tested fallback.

## Release checks

Run the existing printing, sharing and label suites before and after each phase. Pilot with a physical thermal printer and office printer. Include offline recovery, a paper jam, a missing device and a changed default printer. Retain the previous settings version so a shop can restore its working layout without affecting sale data.
