# User management and permissions delivery plan

17 December 2026 · [Research](../vyapar-user-management.md) · [StorePro comparison](../vyapar-user-management-gap.md)

## P0 · Clarify access before changing it

1. Align the main branch permissions guide with the tested list of 18 public IPC channels. Link to the list and explain the session rule. Rename the user service test that checks cashier and signed-out denials. Preserve the separate manager tests.
2. In the existing role editor, compare the user's current and proposed permissions. Group gained and lost capabilities by the shared catalogue. Highlight user administration, profit visibility, data export and restore when affected.
3. Calculate the final decision again in the main process. Keep the current target, proposed grants and last active administrator checks. Record the actor, target and actual role change in the same transaction.

**Acceptance example** — Changing a cashier to manager adds 30 permissions and removes none under the current catalogue. The preview must include user management. Cancelling leaves the account unchanged. Saving applies the new role on the next request. A manager cannot assign administrator or edit an administrator.

## P1 · Pilot a reporting role

Start with a named role for staff who review reports. Inventory the screens and data required for one representative task, such as reviewing daily sales. Check the underlying report queries for sensitive fields before granting general report access. Treat profit, exports, customer details and transaction editing as separate decisions.

| Check | Expected result for the proposed initial role |
|---|---|
| Review the agreed daily report | The report opens with only the approved fields and totals. |
| Open profit reports or export files | Both are unavailable unless explicitly included in the agreed scope. |
| Change a sale, collect payment or edit users | The service denies the operation. |
| Change a current manager to the reporting role | The preview identifies lost privileges and the next request uses the reduced set. |
| Upgrade a populated store | Existing role assignments and approval behavior remain unchanged. |

Add the role through a migration, shared role definitions and renderer labels. Update the role matrix, user service, IPC and screen tests together. Review whether a manager may assign it under the existing grant rule.

## P2 · Decide whether individual exceptions are needed

Collect recurring exceptions that the reporting role and single-request approvals cannot cover. If justified, begin with per-user restrictions. Compute effective access centrally and display the role default, exception and final result. Require review when a role changes or an account is reactivated.

Removing a restriction can increase access. Apply the grant check to both current and proposed effective permissions, including changes that leave the role name untouched. Test a restricted manager editing a peer, an unchanged save, a revoked approver and an attempted loss of the last administrator's management rights. Retain an attributable history of changes.

## P2 · Scope invitations separately

Only introduce invitations if shared company membership is planned. Keep pending invitations distinct from active accounts. Specify who can invite, cancel, re-invite and remove a member, how duplicate contacts are resolved and when an offline device learns of revocation.

Use simulated delivery to test cancellation before acceptance, repeated acceptance, restored membership and a role change while an invitation is pending. For field sales, define who takes custody of stock and outstanding collections before allowing reassignment during a trip. No external invitation is needed for these tests.
