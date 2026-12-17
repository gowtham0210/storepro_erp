# Vyapar vs StorePro — feature gap

Source: static scan of Vyapar's `app.asar` bundle file names (Electron app, local install). No code read, app not run. Full-app analysis timed out, so list is incomplete. Names hint at features; they don't prove behavior. StorePro side from repo modules and `docs/planning/MVP_TASKS.md`.

## Missing in StorePro, by module

### Parties and credit (biggest gap)
- Customer credit, repayments, party ledger (M17 P1, deferred)
- Supplier dues and payments, party statements (M15 P1, deferred; see branch `release-1.1/supplier-dues`)
- Party groups, party-wise P&L
- Payment reminders per party
- Loyalty points

### Sales and transaction types
- Orders (sale/purchase), convert to sale/purchase/return, bulk convert
- Quotations, challans, proforma — not seen in names; verify
- Lite sale form, service reminder
- Tiered / configurable pricing (P1, deferred)
- Custom fields (items, transactions)
- Fixed assets, loan accounts

### Items and inventory
- Item categories, units (verify vs catalogue)
- Serial number tracking + report
- Batch / expiry tracking
- Item stock tracking report
- Manufacturing / consumption report
- Bulk item update
- Low stock summary (verify vs StorePro alerts)

### Accounting and finance
- Bank accounts, bank statement, cash flow, day book, balance sheet
- P&L by item, party, category, bill
- Expense category / item reports, income category reports
- Cheques — not seen; verify

### Tax and compliance
- GSTR1/2/3/4/9/9A, Schedule H1
- HSN / SAC summaries, tax rate report, TCS, TDS, VAT
- Share with CA
- Tally import/export
- E-invoice, e-way bill — not seen; verify

### Reports
- StorePro: Overview, Sales, Top items, Stock, Movements, Purchases, Expenses
- Vyapar adds: discount, party, party-by-item, sale-purchase-by-party, sale graph, custom report builder, audit-trail report

### Online and messaging
- Online store
- WhatsApp bulk share
- Referral, demo request, support app

### Payments and hardware
- EDC (card machine) payments
- Serial port devices (`@serialport`); StorePro M21 incomplete

### Platform and operations
- Multi-device / multi-store sync, Van mode (M28 P2, deferred)
- Cloud sync, auto-update, licensing (M29, deferred)
- Multi-company, passcode lock
- Notifications, message templates
- Import from other apps

## StorePro ahead (per its docs)
- Hardened Electron security
- Backup and restore (M20)
- Crash recovery tests
- Keyboard-first billing
- Accessibility tests

## Unknowns
- Feature behavior, plan gating in Vyapar: unchecked
- "Verify" items: unchecked
- Routes / entry points: not confirmed (analysis incomplete)

## Open questions
- Target store type: grocery only or general retail?
- GST compliance in next release?
- Next: prioritized backlog, or deeper dive on selected Vyapar modules?
