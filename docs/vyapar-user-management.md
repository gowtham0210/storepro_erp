# Vyapar user management, roles and permissions

17 December 2026 · Windows desktop · [StorePro comparison](vyapar-user-management-gap.md) · [Delivery plan](planning/VYAPAR_USER_MANAGEMENT_GAP_PLAN.md)

**A Vyapar user has a membership status, a role and a set of permission overrides.** A support team investigating an access change needs to check all three. Two people with the same role label can have different settings in the editor.

## Roles offered by the invitation form

The `userRoleList` function in the `Constants_Accounting_Chart` bundle builds the following menu. The list describes assignable choices in this form. It does not enumerate every company identity or establish the actions each role can perform.

| Display name | Constant | Availability in the list |
|---|---|---|
| Secondary Admin | `SECONDARY_ADMIN_ID` | Base list |
| Salesman/Biller | `BILLER_SALESMAN_ID` | Base list |
| CA/Accountant | `CA_ACCOUNTANT_ID` | Base list |
| Stock Keeper | `STOCKKEEPER_ID` | Base list |
| Field Salesman | `FIELD_SALESMAN_ID` | Appended when `isUserCountryWhitelistedForDms()` succeeds |

The constants also contain accountant view and edit access labels. Their presence alone cannot establish which reports, records or exports either mode authorizes.

## Membership lifecycle

| Task | Observed branch | Implication |
|---|---|---|
| Invite | The form collects a name and phone number or email. One `inviteUser` call sends contact, country code and role ID. Its success path requires a returned user ID and displays an error if it is missing. | A successful response alone is insufficient to complete this step. |
| Match a profile | A sync handler looks up a server user ID and falls back to a phone or email lookup before choosing an update mode. | Confirm the matched profile when investigating a repeated invitation. This code does not establish global uniqueness. |
| Cancel or remove | A removal handler groups `JOINED` and `LEFT`, with a separate branch for `PENDING`. The user list contains cancel-invite, remove, re-invite, restore and activity controls. | Cancelling an outstanding invitation and removing a member are separate operator actions. The retained history after removal is unknown. |
| Re-invite or restore | The form distinguishes `reInviteUser` and `restoreUser` when writing user details and custom permissions. | Verify the resulting role and overrides when bringing someone back. |
| Change a field assignment | One role-change path checks for a change away from Field Salesman during an ongoing van trip. It opens a separate interaction and returns before the ordinary update. | The trip matters to reassignment. The final options and effect on stock custody require a live fixture. |

## How the permission editor detects changes

1. The form reads cached permission overrides by user ID in edit and re-invite modes. It supplies the selected role and overrides to `ViewEditPermissions`.
2. It compares the proposed overrides with the saved values using `arePermissionOverridesEqual`. An unchanged profile with unchanged overrides exits early. An override-only edit can proceed even when the role stays the same.
3. The edit path passes separate `isRoleChange` and `isPermissionChange` flags and supplies `customPermissions` to `updateUserInDB`.
4. Event helpers calculate a delta from the previous and new roles and override sets. This establishes change tracking in the client. Durable administrator-visible audit history, server enforcement and propagation to offline devices remain unverified.

The [business communication study](vyapar-business-communication.md) gives a concrete consumer of role checks. Its transaction renderer checks SMS access separately from the transaction messaging setting.

## Evidence and limits

REA MCP analyzed `components-components_sync_index_jsx.bundle.js` and the `components-components_AuditTrails_AuditTrails_tsx` bundle ending in `9277be.bundle.js`. Static inspection of decoded branches in those bundles and the separate constants bundle supplied the findings.

- Installed Windows archive SHA-256 `ef7a8ede0c9ac1646301f2df7dde1f8ff1abf87026b27cc38a21dfac410f4266`
- REA parent evidence `ev_5e417c98237ea3cae0d7eecfbf78c87550bcceb04820e49fbce9f58eea392a03`
- REA summary `ev_93102e19e1462e225596f35669bc4f8c4e62f7178413780ecdff3e41539c71a1`

REA recorded 22 integrity discrepancies under `record-and-continue`. Mismatched content remains untrusted. The analysis covered selected client code only. No Vyapar scripts ran, no accounts were changed and no invitations were sent.
