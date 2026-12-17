# GST fixes: correct figures in the GST workbook, invoice number length, supplier GSTIN

Status: **approved and built 2026-12-17** (T1 to T5). The GST practitioner's answers (section 7) are still open.
Source: `docs/vyapar-gst-gap.md` section 2, problems 1, 2, 3, 4 and 6. All were checked again in `main` at `a71b7e0`.

Claude plans and reviews. agy writes the code, one task at a time. Branch: `feat/gst-fixes`, from `main`.

This is not tax advice. The rules marked † need a GST practitioner's confirmation before release.

## 1. What is wrong, and what changes

| #   | Today                                                                | After                                                                               |
| --- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 1   | `SALES26-27-000001` is 17 characters. The GST limit is 16†           | StorePro refuses a series that would pass 16, and warns about one that already does |
| 2   | "Documents issued" shows one row from `INV000001` to `B2B000002`     | One row for each number series                                                      |
| 3   | B2C shows ₹200 for two ₹100 sales with one returned                  | B2C shows ₹100†                                                                     |
| 4   | Credit notes have no state, and don't say which table they belong to | Both are shown                                                                      |
| 6   | A mistyped supplier GSTIN is saved, and its tax counts as credit     | It is refused on save. One already saved gives no credit and is named in the notes  |

## 2. Rules

**Invoice number length (problem 1)**

1. Only for a shop that charges GST. Length = prefix + year part (`26-27-`, 6 characters) + digits (at least 6).
2. So a series that restarts each year can have a prefix of at most **4** characters. Without restart, 8 still fits (14).
3. Checked when a series is added, when "Restart each year" or "Switch on" is pressed, and when the store's invoice prefix changes.
4. **Billing is never stopped.** A shop that already has a long series can keep selling. Settings shows a warning on that series, and
   says to add a new one with a shorter prefix. Switching such a series off, or stopping its restart, is always allowed.
5. Old bills keep their numbers. The workbook notes list how many invoice numbers in the period are longer than 16.

**Documents issued (problem 2)**

6. One row for each prefix, and for each financial year when the number carries it. Same for credit notes.
7. Sales do not store their series, so it is worked out from the number: the longest known prefix that fits, else the text before the
   last 6 digits. This also covers a prefix that was changed later. `INV` and `INV1` must not be mixed.
8. Total, cancelled and net are counted for each row. The rows add up to today's single row.

**Returns in B2C (problem 3)**

9. Every credit note goes to exactly one place†:
   - buyer with a valid GSTIN: credit notes (registered);
   - no GSTIN, and the original invoice was "B2C large": credit notes (unregistered);
   - everyone else: taken off the B2C sheet, by state and rate.
10. The original invoice's value decides "large", also when that invoice is from an earlier month.
11. A month with more returns than sales shows a minus figure. It is not hidden or set to zero.

**Credit notes sheet (problem 4)**

12. New columns: **Place of supply**, and **Where it is reported** ("Credit notes, registered", "Credit notes, unregistered" or
    "Already taken off B2C"). The sheet still lists every note, so it agrees with the returns in the app.
13. **Note value** shows the whole note on each of its rate rows, as the B2B sheet does for invoices, and is not added up. Today a
    note with two rates shows a part on each row. (Found while planning, same function.)

**Supplier GSTIN (problem 6)**

14. Same check as for customers: cleaned, then shape, state and last character. Only in a shop that charges GST. It can stay empty.
15. An existing supplier with a wrong number must have it corrected or cleared at the next edit.
16. A wrong number gives no tax credit. The purchase register says **Check GSTIN** (not "No GSTIN"), and the notes name the supplier.

No database change, so the data stays at version 38.

## 3. Effect on your shop's data (read only, checked today)

Nothing in your own data is wrong today: the prefix is `INV` with no restart (9 characters), you have no other series, none of your 3
suppliers has a GSTIN, and no sale carries IGST. The B2C figures of any month with returns will go down by those returns.

## 4. Tasks

Each task is one agy run for the code and one for its tests, then review, all checks, and one commit.

**T1. Invoice number length**

- Files: `src/shared/invoiceSeries.ts`, `src/shared/ipc/contract.ts` (only if a field is needed), `src/main/sales/salesService.ts`,
  `src/main/sales/salesRepository.ts`, `src/main/store/storeService.ts`, `src/main/index.ts`,
  `src/renderer/src/sales/InvoiceSeriesSection.tsx`, and their tests.
- `GST_NUMBER_MAX = 16` and one shared function for the length, used by both the main program and the screen.
- Done when: `SALES` with restart is refused with a message that says the limit and the longest prefix allowed; `SALE` is accepted;
  `SALES` without restart is accepted; a long series already in the database still bills, shows the warning and can be switched
  off; a shop outside GST is not limited.

**T2. Documents issued by series**

- Files: `src/main/reports/gst/gstReport.ts`, `gstWorkbook.ts`, `gstExport.test.ts`.
- Done when: INV + B2B + a yearly series across 31 March give separate, correct rows; `INV` and `INV1` stay apart; cancelled bills
  count in their own row; a changed prefix gives two rows.

**T3. B2C less returns, and the credit notes sheet**

- Files: same as T2.
- Done when: the ₹200/₹100 example shows ₹100; a return in January of a December B2C large invoice is "unregistered" and not in B2C;
  a month with only returns is negative. **Cross-check test:** B2B + B2C + B2C large, less the credit notes not already taken off,
  equals GSTR-3B 3.1 (a) + (c) for taxable value and each tax, on a mixed month with several rates and states.

**T4. Supplier GSTIN**

- Files: `src/main/purchasing/supplierService.ts`, `src/main/index.ts`, `src/main/reports/gst/gstReport.ts`, `gstWorkbook.ts`,
  `src/main/reports/reportService.ts` (if totals change), `src/renderer/src/purchasing/SupplierDialog.tsx`, test setup, and tests.
- One shared "valid GSTIN" function for buyers and suppliers, so the two cannot differ.
- Done when: a wrong last character is refused with a message on the field; spaces and small letters are cleaned; a wrong number
  already in the table gives zero credit, "Check GSTIN" and a note; a non-GST shop can save any tax number.

**T5. Documents**

- Files: `docs/reports.md`, `docs/purchasing.md`, `docs/pricing-and-tax.md`, `docs/vyapar-gst-gap.md` (mark what is fixed), `CHANGELOG.md`.
- Include a short list of questions for the GST practitioner: rules 2, 9 and 11, and the IGST rule.

## 5. Checks

```bash
npm run typecheck
npm run lint
npx vitest run src/main/reports/gst src/main/sales/invoiceSeries.test.ts src/main/purchasing/supplierService.test.ts
npx vitest run
npm run test:e2e
```

Also: export the workbook from a **copy** of the real database before and after, and compare every sheet. Only the planned cells may
differ.

## 6. Not in this plan

- **Composition scheme** (problem 5). It needs your decision first: are these shops your customers?
- **IGST confirmation.** Only a GST practitioner can give it. No code change.
- Later items from the gap document: nil and exempt table, standard GST unit codes, GSTR-3B 3.2, GST on supplier returns, period
  lock, GSTR-1 JSON.
- Customer CSV import does not check the last character of a GSTIN. The workbook already lists such customers in its notes.

## 7. Questions for the GST practitioner

1. **Invoice number:** is 16 characters the limit, counting every letter, digit and `-`?
2. **Returns from buyers without a GSTIN:** are they taken off the B2C figures, by state and rate, in the month of the return?
3. **More returns than sales:** is a figure below zero entered as it is?
4. **Returns of a B2C large invoice** (above ₹1 lakh, another state): are they entered as credit notes for unregistered buyers, also when
   the invoice is from an earlier month? Is ₹1 lakh still the limit?
5. **IGST:** a buyer with a GSTIN in another state gets IGST by default, and the cashier can change it when the customer collects the
   goods at the shop. Is this default right? (`docs/planning/GST_PHASE_C_PLAN.md`, section 3.)
6. **Documents issued:** is one row for each series right, with cancelled invoices counted inside it?
