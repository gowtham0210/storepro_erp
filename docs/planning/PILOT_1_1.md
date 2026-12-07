# Release 1.1 pilot plan (`PILOT-02`)

This is the plan for the pilot. **The pilot has not started.** It needs one grocery store that sells
on credit, and a person at that store who agrees to take part. This file is ready to use when the
store is found. Results go in section 12 of [ACCEPTANCE_1_1.md](ACCEPTANCE_1_1.md).

## 1. The store

A grocery store that:

- already sells to some customers on credit and keeps a khata book (paper or a spreadsheet),
- buys from suppliers on credit or pays them later,
- has one counter computer running the StorePro MVP, or is ready to start with 1.1.

## 2. Before the pilot starts

| #   | Step                                                                                                              | Done by    | Done |
| --- | ----------------------------------------------------------------------------------------------------------------- | ---------- | ---- |
| 1   | The owner agrees in writing. They are told what is collected: balance checks and feedback only.                    | Team       | No   |
| 2   | Make a backup of the store's data and keep a copy off the computer.                                                | Team       | No   |
| 3   | Upgrade to 1.1 following [release-notes-1.1.md](release-notes-1.1.md). Check one product, one sale and one report match what was there before. | Team | No |
| 4   | List the credit customers from the khata book with their balances. Import them (**Customers → Import CSV**) or enter opening balances. | Owner with team | No |
| 5   | Check each imported balance against the book. Fix any difference before going on.                                  | Owner      | No   |
| 6   | Enter what is owed to suppliers (opening balance on each supplier), and set payment terms.                         | Owner with team | No |
| 7   | Walk the cashier through a credit sale, a repayment, and a return, using [user-guide-release-1-1.md](user-guide-release-1-1.md). | Team | No |
| 8   | Make sure printing works for receipts, repayment receipts and statements on the store's printer.                   | Team       | No   |

## 3. During the pilot (two weeks)

Each day, after closing:

1. The owner opens **Manage → Reports → Owed to us** and compares the total with the khata book's
   total for the day.
2. For any customer where the two differ, write the customer, both amounts, and the cause on the
   check sheet below.
3. Make a backup (or confirm the automatic one ran).

End of week one and end of week two: a short talk with the owner and the cashier (section 5).

## 4. Daily check sheet

Copy this table for each day.

| Date | Total in StorePro | Total in khata book | Difference | Customer(s) that differ | Cause | Fixed in StorePro or in the book |
| ---- | ----------------- | ------------------- | ---------- | ----------------------- | ----- | -------------------------------- |
|      |                   |                     |            |                         |       |                                  |

Causes to look for: a sale written in the book but not in StorePro (or the reverse), a repayment
entered on the wrong customer, a return not recorded, a mistake in the opening balance.

A difference caused by a mistake of the person is **not** a StorePro fault. A difference with no cause
that the team can find is treated as a defect and is looked at the same day.

## 5. What to ask

- What did you do most often, and was it quick enough at the counter?
- Where did you stop and not know what to do?
- What was missing?
- Did you trust the figures? Why or why not?
- Was a printed receipt or statement clear to the customer?
- Did any report not match what you expected?

Write down the answers in the owner's own words. Do not collect more than is needed: no customer
names or amounts outside what the store already enters in StorePro, and nothing is taken off the
computer without the owner's agreement.

## 6. When the pilot passes

- Two weeks with no balance difference left unexplained.
- Both supplier totals (the **We owe** report and the supplier statements) match the supplier
  invoices and payments.
- No unresolved critical defect.
- The owner says they would use it for real.

Then record the result as PI-01 to PI-06 in [ACCEPTANCE_1_1.md](ACCEPTANCE_1_1.md).
