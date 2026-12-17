# Purchase & Procurement Management

[Progress and evidence](VYAPAR_RESEARCH_PROGRESS.md) · [StorePro comparison](vyapar-procurement-gap.md) · [Delivery plan](planning/VYAPAR_PROCUREMENT_GAP_PLAN.md)

**An order, a scanned bill and a posted purchase are distinct records.** The [transaction study](vyapar-sales-transaction-types.md) found purchase orders with open, overdue and completed states. The observed open-order action converts the whole order to a purchase. An advance may affect money before goods arrive. The order itself does not receive stock.

The `UploadBill_ocr-purchase-bill-list` bundle exposes separate actions for previewing the uploaded document, creating a purchase bill and handling offline mode. It also references a converted-bill event and a webview load failure. The preview action maps to a file download.

**Unverified** — Whether extraction matches supplier SKUs, checks duplicate bills or creates a draft automatically. The observed full conversion action does not rule out other receiving paths.
