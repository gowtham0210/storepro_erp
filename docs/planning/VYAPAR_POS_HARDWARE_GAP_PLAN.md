# POS Hardware & EDC Integration delivery plan

[Research](../vyapar-pos-hardware.md) · [Gap analysis](../vyapar-pos-hardware-gap.md) · [Progress](../VYAPAR_RESEARCH_PROGRESS.md)

1. Build a simulated terminal with setup, verification, payment request, status lookup and cancellation outcomes. Keep manual card entry distinguishable from verified approval.
2. Associate a stable payment attempt with the bill, amount and terminal. Show pending, confirmed, declined or unknown. Reconcile unknown results before another charge. Keep only necessary receipt references.
3. Print verified payment details after confirmation. Let the cashier retry printing separately. Provide a daily list of unmatched terminal payments and local sales.

**Acceptance** — Simulate approval of ₹750 with a lost response. Recover the same transaction ID through status lookup, deliver the confirmation twice and interrupt printing. Expect one confirmed payment, one sale, a permitted reprint and no further terminal request. Also test a decline and an amount mismatch.
