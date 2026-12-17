# User management and permissions gap analysis

17 December 2026 · [Vyapar research](vyapar-user-management.md) · [Proposed work](planning/VYAPAR_USER_MANAGEMENT_GAP_PLAN.md)

Compared against [StorePro main at c961f14](https://github.com/gowtham0210/storepro_erp/tree/c961f14bb96de25d464b57b4410b1fcb7a3d0ec0) after refreshing both GitHub branches.

**The clearest missing workflow is recurring access for an accountant.** An employee who needs reports but should have no user administration rights cannot be assigned that combination through the four fixed roles. A manager can view reports and also manage users. Cashiers and inventory operators lack report access. Giving the employee a manager account would grant unrelated responsibilities.

## Role comparison

The counts below use the 43 codes in `src/shared/permissions.ts` and the migrated role assignments asserted by `src/main/auth/rolePermissions.test.ts`. Vyapar labels indicate comparable jobs only. Do not automatically map users by title.

| Vyapar form choice | StorePro candidate | What to review |
|---|---|---|
| Secondary Admin | Manager, 40 permissions | Managers lack settings editing, backup restoration and data import. They can manage accounts subject to the grant rule. Verify duties before assignment. |
| Salesman/Biller | Cashier, 10 | Includes quotations, customer management and credit collection. Check whether every biller should handle customer credit. |
| Stock Keeper | Inventory operator, 8 | Includes purchasing and supplier management alongside products, inventory and stock adjustment. Review purchasing authority separately. |
| CA/Accountant | No dedicated role | Decide separately on ordinary reports, profit figures and export. None of the four roles isolates these duties. |
| Field Salesman | No direct role match | A cashier assignment alone does not model trip responsibility or reassignment during a trip. Defer this mapping until a field-sales workflow exists. |

StorePro's administrator has all 43 permissions. The Vyapar invitation menu alone cannot establish an equivalent owner role.

## Existing protections worth retaining

- **Account lifecycle.** `src/main/users/userService.ts` supports local account creation, editing, deactivation, reactivation and password reset. It checks the current target and proposed role against the operator's authority and protects the last active administrator. A manager can manage another manager, cashier or inventory operator. Administrator accounts are outside that manager's authority.
- **Access changes.** `src/main/auth/authorization.test.ts` verifies role changes on the next request. It also covers one-request approvals, expiry, session end and deactivated approvers. These approvals handle individual exceptions. Vyapar's editor also supports saved changes for a particular user.
- **Review.** `src/renderer/src/pages/UsersPage.tsx` has a read-only role matrix, filters grantable roles and warns about losing one's own access. `AuditLogPage.tsx` offers a person filter. A preview of permissions gained and lost would help before saving an edit.
- **Membership.** The reviewed StorePro account flow uses local usernames and passwords. A remote invitation, pending acceptance, cancellation and cross-device revocation would require a separate membership model. Keep local account creation usable offline.

## Documentation discrepancies

The [permissions guide on main](https://github.com/gowtham0210/storepro_erp/blob/c961f14/docs/permissions.md) says nine IPC channels are public. The explicit list in `src/main/ipc/accessControl.test.ts` contains **18**, including licensing, recovery, setup and sample data. Public refers to the session requirement at the service boundary. Individual operations may impose additional checks. This discrepancy alone does not establish unauthorized access.

The user service test titled “is for administrators only” checks a cashier and a signed-out caller. Separate manager tests confirm delegated account management. Rename the test to describe its actual assertions. The documentation count and test title are recorded here for follow-up on main.

## Verification

All 48 tests passed in six suites using Vitest 5.0.5 in a temporary copy of the pinned source. Coverage included user service, seeded permissions, authorization, IPC access control, renderer permissions and shared permission helpers. The renderer emitted an undefined mock query warning for `sales:list-series`. No live accounts or external services were used.
