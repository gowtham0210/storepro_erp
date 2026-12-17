# POS Hardware & EDC Integration gap analysis

[Research](vyapar-pos-hardware.md) · [StorePro baseline](VYAPAR_RESEARCH_PROGRESS.md) · [Plan](planning/VYAPAR_POS_HARDWARE_GAP_PLAN.md)

StorePro's `src/main/printing/printingService.test.ts` verifies that printer failure preserves a saved sale, reprints require permission, scale barcodes resolve correctly and shelf labels print. These are useful POS foundations.

A recorded card tender cannot on its own prove a terminal approved the amount. The reviewed application paths showed no dedicated EDC enrolment and reconciliation workflow. The highest-impact case is a terminal that approves while the desktop loses the response. A second charge could duplicate the first payment.
