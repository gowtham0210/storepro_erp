# Purchase & Procurement Management gap analysis

[Research](vyapar-procurement.md) · [StorePro baseline](VYAPAR_RESEARCH_PROGRESS.md) · [Plan](planning/VYAPAR_PROCUREMENT_GAP_PLAN.md)

StorePro already handles split deliveries. In `src/main/purchasing/purchaseService.test.ts` drafts leave stock unchanged, posting adds it once and the last receipt closes the order. A waiting draft blocks manual closure. The service checks supplier and item matches and requires a unique bill number per supplier.

**Decision** — Keep split receipts. The tests explicitly accept over-receipt. Decide whether excess quantities need review, especially when a scanned number could be wrong. No equivalent scanned-bill review workflow surfaced in the purchasing paths. The [supplier study](vyapar-supplier-dues.md) covers the payable after posting.
