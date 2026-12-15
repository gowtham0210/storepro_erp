# StorePro vs Vyapar — sales and transaction types: coverage and plan

Compares [`docs/vyapar-sales-transaction-types.md`](../vyapar-sales-transaction-types.md) (Vyapar, static research, 2026-12-13) with StorePro `main` at `2b491b7` (2026-12-13).

At that commit:
- Release 1.1 (party ledgers, credit, returns, pricing) and 1.2 (electronics serials and warranty) are merged.
- 1.2.1 (A4 invoice) is merged; 1.2.2 is in progress.
- The GST Excel export (phases A–B) is built.
- IGST (GST phase C) is planned only.

## 1. Coverage

**Method.** 136 Vyapar capabilities from the research doc, grouped A–H. Each is scored Full = 1, Partial = 0.5, None = 0. Two are N/A and left out (recycle bin: StorePro never deletes, by design; Vyapar's bulk import is cloud-assisted). That leaves 134, all weighted equally, so this measures breadth, not value.

| Area | Items | Full | Partial | None | **Coverage** |
|---|---|---|---|---|---|
| A. Transaction types | 23 | 12 | 1 | 10 | 54% |
| B. Conversions | 9 | 3 | 1 | 5 | 39% |
| C. Sale form | 47 | 22 | 9 | 16 | 56% |
| D. Settings and rules | 14 | 7 | 1 | 6 | 54% |
| E. Returns / cancel | 9 | 9 | 0 | 0 | **100%** |
| F. Compliance, print, share | 15 | 4 | 3 | 8 | 37% |
| G. Reports | 15 | 8 | 4 | 3 | 67% |
| H. Data / integrations | 2 | 1 | 0 | 1 | 50% |
| **All** | **134** | 66 | 19 | 49 | **≈56%** |

The earlier 39% was scored against a local checkout 162 commits behind `origin/main`.

**Reading it.**
- StorePro now matches or beats Vyapar on counter sales, returns and exchanges, party money (receipts, payments, credit, ageing), price lists, the A4 invoice and the GST workbook for the auditor.
- The big remaining gaps are Vyapar's **document chain** (quotation → order → challan → invoice, with conversion) and **IGST / place of supply**.
- Sharing (WhatsApp, templates) is missing, and so are the small **form extras** (free qty, additional charges, custom fields, several prefixes).
- E-invoice and e-way bill are not started.

## 2. Where StorePro is ahead (keep)

| StorePro | Vyapar (research) |
|---|---|
| Return tied to its invoice; quantity cap enforced by a DB trigger; exact pro-rata credit | Link is the copied invoice no./date; no cap found |
| Restock / quarantine / write-off on returns; exchange in one step; per-line reasons; return window | Not seen |
| Append-only: void and reversal, never delete | Delete plus a recycle bin |
| Idempotent, atomic checkout with its audit entry; crash-safe held bills | Not seen / hold unknown |
| One-time manager approval for discount, price, void, return, credit limit and reprint | Passcode for edit/delete |
| Price lists, quantity slabs, scheduled prices, offers with a below-margin warning | Wholesale price and party-wise rate |
| GST workbook: GSTR-1 B2B/B2C, credit notes, HSN B2B/B2C, documents issued, 3B 3.1 and ITC, registers | GSTR reports plus JSON |
| Serial/IMEI history, warranty lookup and claims | Serial column only |
| Reports reconciled by tests | — |

## 3. Gap list

F = full, P = partial, N = none.

**A. Types**
- F: sale, POS sale, credit note, void, Payment-In, Payment-Out, purchase (GRN), debit note (supplier return / credit note), PO, expense, party opening balance, stock adjustment.
- P: lite sale.
- N: sale order, estimate/quotation, proforma, delivery challan, other income, repeat invoice, fixed assets, job work, godown transfer, bank/cheque/loan/journal.

**B. Conversions**
- F: PO → purchase (partial, auto-close), sale → return, purchase → return.
- P: document statuses (PO only).
- N: SO → sale (incl. partial), estimate/proforma → sale/SO, challan → sale, bulk convert.

**C. Sale form**
- F: walk-in, quick-add customer, auto number, fractional qty, pack sizes, line discount, item tax and cess, HSN, MRP check, price lists, bill discount, round off, split payments (auto-balance), UPI reference, received/balance, link repayments to invoices, credit sale, credit limit and headroom, hold/resume, save & print, shortcuts, barcode and weight barcodes.
- P:
  - customer details: the snapshot is kept, but there is no shipping address
  - back-dating
  - due dates: overdue days only, no per-invoice terms
  - place of supply: printed, but no IGST
  - secondary unit
  - with/without tax: store-level only
  - serials: electronics only, no batch or expiry
  - cheque: supplier side
  - multiple open bills: held bills only
- N: multiple prefixes, PO no./date, custom fields, free qty, line description, last-5 prices, additional charges, txn-level tax, TCS/TDS, reverse charge, loyalty, gateway/card machine, duplicate invoice, show profit, multi-currency, multi-firm.

**D. Settings and rules**
- F: per-type sequences, duplicate check, inclusive/exclusive, negative stock, approvals, roles, audit.
- P: feature toggles.
- N: FY prefix reset, intra/inter-state, composite scheme, "own transactions only" restriction, lock date, renaming document types.

**E. Returns**
- All F.

**F. Compliance, print, share**
- F: thermal receipt, marked reprint, amount in words, copies.
- P: A4/A5 invoice (electronics stores only until `A4-18`), PDF (A4 only), header/footer text.
- N: e-invoice, e-way bill, per-type T&C, signature, UPI QR on invoice, WhatsApp/SMS/email, templates, payment link.

**G. Reports**
- F: sales, purchases, party-wise, item-wise, tax-rate, HSN, receivables/payables, CSV, plus hourly, cashier, category and returns.
- P: P&L (profit and margin only, no expenses), discount, GSTR-1/3B (Excel workbook; no JSON, no IGST or B2CL), Excel/PDF (GST tab only).
- N: day book, order reports, bill-wise profit.

**H. Data and integrations**
- F: audit.
- N: online store orders.

## 4. Features to implement (prioritised)

| Pri | Feature | Why | Depends on |
|---|---|---|---|
| P0 | Finish 1.2.2: `A4-18` (A4 for every store), `M15-20`, `A4-13` printer test, `A4-01` GST review | In flight; turns A4 and PDF to full for grocery | — |
| P1 | **IGST and place of supply**: build `GST_PHASE_C_PLAN.md`, plus shipping address and B2CL | The A4 already prints a place of supply that can disagree with CGST/SGST | A4-01 review |
| P1 | **Sales documents**: estimate/quotation, sale order (advance, reserved stock), delivery challan; convert to invoice in full or in part; bulk convert | Biggest remaining gap (types + conversions ≈ 10 items) | A4-18 for printing |
| P1 | **Share**: WhatsApp/email with the PDF, message templates per document; UPI QR, signature and per-type T&C on the A4 | Daily use; PDF already exists | A4-18 |
| P2 | **Form extras**: free qty, line description, additional charges, payment terms → due date on credit invoices, PO ref, custom bill fields, last-5 prices, duplicate invoice, show profit | Cheap wins on the existing form | — |
| P2 | **Numbering**: several prefixes per document type, FY reset, renaming document types | Common request | — |
| P2 | **Reports**: day book, order/challan reports, bill-wise profit, full P&L (with expenses), discount report, Excel/PDF for every tab | Mostly assembly on existing views | sales documents |
| P3 | GSTR-1 JSON, e-invoice (IRN, QR) and e-way bill through a GSP | Large sellers only; online and a GSP contract | IGST |
| P3 | Repeat invoice, other income, TCS, reverse charge, composite-scheme mode, "own transactions only" restriction, lock date | Narrow audiences | various |
| Later | Loyalty, payment gateway / card machine, online store, multi-firm, multi-currency, batch/expiry (pharmacy), fixed assets, job work, godown transfer, bank/cheque/loan accounts | Separate modules or the P2 roadmap | M26–M28 |

## 5. Plan

Rules carried over from earlier releases: integer money, append-only documents, one transaction per business event with its audit entry, forward-only migrations each with an upgrade test, shared pure calculation functions, and permission plus audit on everything.

### Phase A — Finish 1.2.2 (existing tasks)
`A4-18`, `M15-20`, `A4-13`, `A4-01`, `PILOT-03`. After it: A4 and PDF count as full.

### Phase B — GST phase C: IGST and place of supply (existing plan)
Build `GST_PHASE_C_PLAN.md`. Additions from this comparison:
| Task | Description | Size |
|---|---|---|
| GSTC-x1 | **Done 2026-12-13.** Shipping address on the sale snapshot (customer default, editable on the bill), printed on the A4 | M |
| GSTC-x2 | **Done 2026-12-13.** B2CL in the GST workbook once the buyer state exists | S |

### Phase C — Sales documents and conversion (new module M31)
| Task | Description | Size |
|---|---|---|
| M31-01 | **Done 2026-12-13** (migration `0029`: `sales_documents`, items and tax rows, numbers EST/SO/DC; the `document_links` table comes with M31-05). Migration: `sales_documents` (estimate, sale_order, delivery_challan) with lines and taxes; statuses open → partial → closed / cancelled; sequences `EST`, `SO`, `DC`; `document_links(source line → invoice line, qty)` | L |
| M31-02 | **Done 2026-12-13, with A4 print and PDF** (create, edit while open, cancel, list; priced and taxed like a bill, IGST included; Sell → Quotations); the A4 print and PDF are still to do. Estimate/quotation: create, edit while open, validity date, A4 print and PDF; no stock or money effect | M |
| M31-03 | **Done 2026-12-13, with the advance payment** (screens, reserved stock view; see `docs/sales-documents.md`). Sale order: customer required; advance through the existing receipt ledger; due date; `v_reserved_stock` shown in Inventory | L |
| M31-04 | **Done 2026-12-13** except the A4 print (goods leave stock when it is made). Delivery challan: goods out before the invoice (stock rule per Q1), A4 print with "Received by" | M |
| M31-05 | **Done 2026-12-13, with the advance spent on the invoice.** Convert to invoice: load into Billing, edits allowed, **partial** leaves the remainder open, the source closes when fully invoiced, editing a converted source is blocked; the order's advance is applied to the invoice | L |
| M31-06 | **Done 2026-12-13.** Bulk convert several challans/orders of one customer into one invoice, with mismatch warnings | M |
| M31-07 | **Done 2026-12-15** (status, search, overdue, and links both ways). Lists under Sell: Quotations, Orders, Challans; filters (status, overdue, customer, dates); links both ways | M |
| M31-08 | **Done 2026-12-13.** Voiding a converted invoice reopens the source quantities (per Q2) | S |
| M31-09 | **Done 2026-12-13** (`quote.manage`, `order.manage`, `challan.manage`; a cashier may quote; audit actions `estimate.*`, `sale_order.*`, `delivery_challan.*`). Permissions `quote.manage`, `order.manage`, `challan.manage`; audit actions; role matrix | S |
| M31-10 | **Mostly done** (`documents/*.test.ts`; upgrade covered by the migration tests). Tests: partial arithmetic, reserved stock, atomic conversion, void reopen, permissions, upgrade | M |

### Phase D — Sharing and invoice finish (new module M33)
| Task | Description | Size |
|---|---|---|
| M33-01 | **Done 2026-12-15.** WhatsApp share: `wa.me/<phone>` with a template text; PDF saved for attaching (no API) | S |
| M33-02 | **Done 2026-12-15.** Email: default mail client with the PDF saved and revealed (no SMTP) | S |
| M33-03 | **Done 2026-12-15.** Message templates per document type (variables: number, amount, balance, due date) | M |
| A4-19 | **Done 2026-12-15** (A4 and thermal; thermal not tried on a real printer). UPI QR (store VPA + amount) on the A4 and thermal receipts | S |
| A4-20 | **Done 2026-12-15.** Signature image/text and per-document-type T&C on the A4 | S |

### Phase E — Form and numbering extras (M11/M13)
| Task | Description | Size |
|---|---|---|
| M11-14 | Free quantity (zero value, stock out, own column; GST rule per Q3) | M |
| M11-15 | **Done 2026-12-15.** Line description, printed | S |
| M11-16 | Additional charges ×3 (name, amount, tax class), in the tax summary and GST export | M |
| M11-17 | **Done 2026-12-15.** Payment terms per customer → due date on each credit invoice; overdue from the due date | M |
| M11-18 | **Done 2026-12-15.** PO no./date on the sale | S |
| M11-19 | **Done 2026-12-15** (names typed on each bill, text only; no Settings list yet). Custom bill fields (up to 4), stored and printed | M |
| M11-20 | **Done 2026-12-15** (in the item edit box). Last 5 prices to this customer in the item picker | S |
| M11-21 | **Done 2026-12-15.** Duplicate an invoice into a new bill | S |
| M11-22 | **Done 2026-12-15** (on a past invoice, not on the open bill). Show profit on the bill (needs `report.view`) | S |
| M13-07 | **Done 2026-12-15** (sale invoices only). Several prefixes per document type, one default; optional FY reset | M |
| M13-08 | **Done 2026-12-15** (A4 pages; not the thermal receipt). Rename document types on print (e.g. "Tax Invoice", "Bill of Supply") | S |

### Phase F — Reports (M19)
| Task | Description | Size |
|---|---|---|
| M19-21 | **Done 2026-12-15.** Day book: every document of a day with money in/out | M |
| M19-22 | **Done 2026-12-15.** Order and challan reports (open, partial, overdue; item-wise pending) | M |
| M19-23 | **Done 2026-12-15.** Bill-wise profit (cost snapshot on `sale_items`) | S |
| M19-24 | **Done 2026-12-15** (no other-income entry exists, so not included). Full P&L: profit and margin less expenses, other income | M |
| M19-25 | **Done 2026-12-15.** Discount report by party and item | S |
| M19-26 | **Done 2026-12-15.** Excel and PDF export for every report tab (reuse the GST workbook writer and A4 PDF) | M |

### Phase G — E-filing (M34; needs a decision first)
GSTR-1 JSON; GSP choice; e-invoice (IRN, signed QR, cancel window, void blocked while an IRN is active); e-way bill (sale and challan, transport details, 24 h cancel).

### Expected coverage (same 134-item scale)
| After phase | Coverage |
|---|---|
| Now | ≈56% |
| A (1.2.2) | ≈57% |
| B (IGST) | ≈59% |
| C (sales documents) | ≈66% |
| D (sharing) | ≈70% |
| E (form extras) | ≈79% |
| F (reports) | ≈82% |
| G (e-filing) | ≈85% |

The remaining ~15% is the "Later" list.

## 6. Decisions: recommended answers (2026-12-13)

Status: **recommended, not yet confirmed by the owner.** Have a GST practitioner check Q3 and Q4 as part of `A4-01`.

| # | Question | Recommendation | Reason |
|---|---|---|---|
| Q1 | Does a delivery challan move stock out or only reserve it? | **Move it out.** The invoice made from the challan does not move it again; a quantity changed at conversion is moved back. | The goods have physically left the shop. Reserving only would make a stock count disagree with the books. Fits StorePro's document-derived stock ledger. (Vyapar only reserves.) |
| Q2 | Does voiding a converted invoice reopen the order? | **Yes, automatically, with an audit entry.** The owner can then cancel the order. A challan-based invoice reopens its challan, with the goods still out. | The void gives the stock back and the customer still hasn't been supplied, so the order is open again. Vyapar's behaviour: unknown. |
| Q3 | GST treatment of free quantity? | **No separate GST on free units in a sale offer** (CBIC Circular 92/11/2019). Free qty is its own zero-value column; stock goes out; tax only on the paid value; input credit not reversed. Free samples with no sale stay out of this feature. | "Buy 10 get 1 free" is one supply, taxed on what is paid. |
| Q4 | GSP for e-invoice / e-way bill; is internet needed? | **Internet: always** (the IRN and e-way bill number come from government systems). **No GSP for now.** Add fields to type in the IRN and e-way bill number made on the portal; integrate a GSP (e.g. ClearTax, Masters India, IRIS) when a customer needs it. | E-invoice is mandatory only above ₹5 crore turnover; an e-way bill only for goods moved above ₹50,000. Direct government API access is meant for large taxpayers. |
| Q5 | After 1.2.2, IGST or sales documents first? | **IGST first** (Phase B before Phase C). | It fixes a correctness bug: the A4 can print another state as place of supply while charging CGST + SGST. The plan exists and the work is smaller. |
| Q6 | Is the target grocery + electronics only, or also wholesale? | **Owner to decide.** | Retail only: put sharing, form extras and reports ahead of IGST, sales documents and e-way bills. Also wholesale: IGST, quotation/order/challan, payment terms and e-way bills become top priority. |
| Q7 | Is e-filing in scope at all? | **Not now.** Keep the GST Excel export for the practitioner, plus the manual IRN / e-way bill number fields from Q4. Revisit if wholesale or larger customers ask. | Direct filing and a GSP add cost, internet dependence and legal risk that most target shops (under ₹5 crore) don't need. |

Effect on the plan if accepted:
- Phase G shrinks to two fields for typing in the IRN and e-way bill number. GSTR-1 JSON and GSP integration move to "Later".
- M31-04 moves stock out on the challan.
- M31-08 reopens the source automatically.
- M11-14 follows Q3.

## Unresolved questions
- Q6: retail only, or also wholesale?
- Accept Q1–Q5 and Q7 as recommended?
- Do these phases become Release 1.3?
