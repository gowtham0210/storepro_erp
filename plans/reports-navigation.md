# Reports page: a grouped list of reports on the left

Status: **built 2026-12-16**.

## Goal

The Reports page has 22 tabs (19 without the Electronics module) and they wrap onto two or three rows. Later phases add more.
Replace them with a list on the left of the page, under group headings, with the chosen report on the right. The owner asked for
this layout after seeing Vyapar's. An earlier idea, two rows of grouped tabs, was dropped: it needs two clicks to change group.

## Groups

| Heading             | Reports                                                                             |
| ------------------- | ----------------------------------------------------------------------------------- |
| (none, first)       | Overview                                                                            |
| Sales               | Sales, Sales by, Top items, Items by party, Discounts, Returns, Orders and challans |
| Stock and purchases | Stock, Stock detail, Stock movements, Purchases                                     |
| Accounts            | Profit, Day book, Expenses, GST                                                     |
| Money owed          | Owed to us, We owe, Credit reminders                                                |
| Devices             | Devices in stock, Warranty, Devices sold (Electronics module only)                  |

## Rules

- The list is 192 pixels wide. It stays in view while the report scrolls, and scrolls by itself when the window is short.
- In a window too narrow for both (less than 928 pixels for the page itself, so about 1230 with the side menu open), a "Report" dropdown with the same groups replaces the list, so wide tables
  keep their space.
- Report ids and the address (`/reports?tab=stockDetail`) stay the same. The chosen period is kept when the report changes.
- A report a person may not see (Profit, GST, devices) stays hidden. A heading with no visible report is hidden.
- Each group is a vertical `tablist` named by its heading, and each report keeps `role="tab"`. Up and Down move between reports.
- Colours and sizes come from StorePro's own tokens. Nothing is copied from Vyapar except the idea.
- Only the Reports page changes.

## Task (agy, one run)

Files:

- `src/renderer/src/pages/ReportsPage.tsx`
- New: `src/renderer/src/reports/reportGroups.ts` (the groups and the visibility rule, no React)
- New: `src/renderer/src/reports/ReportList.tsx` (the list and the dropdown)
- New: `src/renderer/src/reports/reportList.test.tsx`

Existing tests should pass unchanged, because every report keeps its name and role.

Done when tests prove:

- Every report id belongs to exactly one group.
- A link to each report selects it in the list and in the dropdown.
- Choosing from the list or the dropdown opens the report and keeps the period.
- Profit, GST and Devices are hidden when they should be, and an unknown `tab` opens Overview.
- Up, Down, Home and End work in the list.

## Checks (Claude)

Type check, lint, the full test suite, the accessibility and navigation end-to-end tests, and a look at the real app at 1024, 1280
and 1920 pixels wide and at 150% text size. The widest tables (GST, Items by party, Stock detail) must not be cut off.
