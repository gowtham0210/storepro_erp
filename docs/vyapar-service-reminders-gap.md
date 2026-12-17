# Service Reminders & After-Sales gap analysis

[Research](vyapar-service-reminders.md) · [StorePro baseline](VYAPAR_RESEARCH_PROGRESS.md) · [Plan](planning/VYAPAR_SERVICE_REMINDERS_GAP_PLAN.md)

StorePro's `src/main/electronics/warrantyClaims.test.ts` covers claim status, device history, permissions and out-of-warranty approval. A recurring service can be due without a warranty claim. A customer may also own two devices bought on different dates.

The existing [message composer](vyapar-business-communication-gap.md) can open a draft for an operator. The reviewed code exposed no dedicated recurring service queue with per-device completion and next-due rules. A payment reminder would give the customer the wrong reason for contact.
