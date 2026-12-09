import type {
  WarrantyClaim,
  WarrantyClaimFilter,
  WarrantyClaimList,
  WarrantyClaimStatus,
  WarrantyClaimStep,
  WarrantyClaimStepType,
  WarrantyClaimSummary
} from '@shared/ipc/contract'
import { Repository } from '../db/repository'

/** Claims not yet finished: a device has at most one (migration 0025). */
export const FINISHED_CLAIM_STATUSES: readonly WarrantyClaimStatus[] = ['HANDED_BACK', 'CANCELLED']

const DEFAULT_LIMIT = 50

interface ClaimRow {
  warranty_claim_id: number
  claim_number: string
  status: WarrantyClaimStatus
  status_at: number
  serial_unit_id: number
  product_name: string
  variant_name: string | null
  serial_primary: string
  serial_secondary: string | null
  sale_id: number
  invoice_number: string
  customer_name: string | null
  customer_phone: string | null
  problem: string
  out_of_warranty: number
  reason: string | null
  opened_at: number
  opened_by_name: string
  approved_by_name: string | null
}

/** A claim with the device as it is called now and the sale its warranty comes from. */
const CLAIM_SELECT = `
  SELECT c.warranty_claim_id, c.claim_number, st.status, st.status_at, c.serial_unit_id,
         p.name AS product_name, v.variant_name, cur.serial_primary, cur.serial_secondary,
         s.sale_id, s.invoice_number, cu.name AS customer_name, cu.phone AS customer_phone,
         c.problem, c.out_of_warranty, c.reason, c.opened_at,
         ou.display_name AS opened_by_name, au.display_name AS approved_by_name
  FROM warranty_claims c
  JOIN v_warranty_claim_status st ON st.warranty_claim_id = c.warranty_claim_id
  JOIN v_serial_current cur ON cur.serial_unit_id = c.serial_unit_id
  JOIN product_variants v ON v.variant_id = cur.variant_id
  JOIN products p ON p.product_id = v.product_id
  JOIN sale_items si ON si.sale_item_id = c.sale_item_id
  JOIN sales s ON s.sale_id = si.sale_id
  LEFT JOIN customers cu ON cu.customer_id = s.customer_id
  JOIN users ou ON ou.user_id = c.opened_by_user_id
  LEFT JOIN users au ON au.user_id = c.approved_by_user_id`

function toSummary(r: ClaimRow): WarrantyClaimSummary {
  return {
    claimId: r.warranty_claim_id,
    claimNumber: r.claim_number,
    status: r.status,
    statusAt: r.status_at,
    serialUnitId: r.serial_unit_id,
    productName: r.product_name,
    variantName: r.variant_name,
    serialPrimary: r.serial_primary,
    serialSecondary: r.serial_secondary,
    saleId: r.sale_id,
    invoiceNumber: r.invoice_number,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    problem: r.problem,
    outOfWarranty: r.out_of_warranty === 1,
    reason: r.reason,
    openedAt: r.opened_at,
    openedByUserName: r.opened_by_name,
    approvedByUserName: r.approved_by_name
  }
}

/**
 * Warranty claims and their steps (M25-19). Both tables are append-only; the claim's status is
 * read from v_warranty_claim_status. The rules that must hold even if a service has a bug are
 * triggers in migration 0025.
 */
export class WarrantyClaimRepository extends Repository {
  insertClaim(claim: {
    serialUnitId: number
    saleItemId: number
    problem: string
    outOfWarranty: boolean
    reason: string | null
    openedByUserId: number
    approvedByUserId: number | null
    requestKey: string
  }): { claimId: number; claimNumber: string } {
    const claimNumber = this.nextDocumentNumber('warranty_claim', (candidate) =>
      Boolean(
        this.db.get('SELECT 1 AS taken FROM warranty_claims WHERE claim_number = ?', [candidate])
      )
    )
    const claimId = this.insert('warranty_claims', {
      claim_number: claimNumber,
      serial_unit_id: claim.serialUnitId,
      sale_item_id: claim.saleItemId,
      problem: claim.problem,
      out_of_warranty: claim.outOfWarranty ? 1 : 0,
      reason: claim.reason,
      opened_at: this.now(),
      opened_by_user_id: claim.openedByUserId,
      approved_by_user_id: claim.approvedByUserId,
      request_key: claim.requestKey
    })
    return { claimId, claimNumber }
  }

  insertStep(step: {
    claimId: number
    type: WarrantyClaimStepType
    byUserId: number
    approvedByUserId: number | null
    serviceCentre?: string | null
    /** REPLACED only (M25-20). */
    replacementSerialUnitId?: number
    warrantyEndsOn?: string
    note: string | null
  }): number {
    return this.insert('warranty_claim_events', {
      warranty_claim_id: step.claimId,
      event_type: step.type,
      occurred_at: this.now(),
      by_user_id: step.byUserId,
      approved_by_user_id: step.approvedByUserId,
      service_centre: step.serviceCentre ?? null,
      replacement_serial_unit_id: step.replacementSerialUnitId ?? null,
      warranty_ends_on: step.warrantyEndsOn ?? null,
      note: step.note
    })
  }

  findByRequestKey(requestKey: string): { claimId: number; serialUnitId: number } | null {
    const row = this.db.get<{ warranty_claim_id: number; serial_unit_id: number }>(
      'SELECT warranty_claim_id, serial_unit_id FROM warranty_claims WHERE request_key = ?',
      [requestKey]
    )
    return row ? { claimId: row.warranty_claim_id, serialUnitId: row.serial_unit_id } : null
  }

  /** Where a claim stands, for checking the next step. */
  status(
    claimId: number
  ): { claimNumber: string; status: WarrantyClaimStatus; serialUnitId: number } | undefined {
    const row = this.db.get<{
      claim_number: string
      status: WarrantyClaimStatus
      serial_unit_id: number
    }>(
      `SELECT c.claim_number, st.status, c.serial_unit_id
       FROM warranty_claims c
       JOIN v_warranty_claim_status st ON st.warranty_claim_id = c.warranty_claim_id
       WHERE c.warranty_claim_id = ?`,
      [claimId]
    )
    return row
      ? { claimNumber: row.claim_number, status: row.status, serialUnitId: row.serial_unit_id }
      : undefined
  }

  /** The device's claim that is not finished yet, if it has one. */
  unfinishedClaimFor(serialUnitId: number): { claimId: number; claimNumber: string } | undefined {
    const row = this.db.get<{ warranty_claim_id: number; claim_number: string }>(
      `SELECT c.warranty_claim_id, c.claim_number
       FROM warranty_claims c
       JOIN v_warranty_claim_status st ON st.warranty_claim_id = c.warranty_claim_id
       WHERE c.serial_unit_id = ? AND st.status NOT IN ('HANDED_BACK', 'CANCELLED')
       ORDER BY c.warranty_claim_id DESC LIMIT 1`,
      [serialUnitId]
    )
    return row ? { claimId: row.warranty_claim_id, claimNumber: row.claim_number } : undefined
  }

  find(claimId: number): WarrantyClaim | undefined {
    const row = this.db.get<ClaimRow>(`${CLAIM_SELECT} WHERE c.warranty_claim_id = ?`, [claimId])
    return row ? { ...toSummary(row), steps: this.steps(claimId) } : undefined
  }

  /** Newest first. */
  list(filter: WarrantyClaimFilter): WarrantyClaimList {
    const where: string[] = []
    const params: (string | number)[] = []
    const status = filter.status ?? 'all'
    if (status === 'unfinished') {
      where.push("st.status NOT IN ('HANDED_BACK', 'CANCELLED')")
    } else if (status !== 'all') {
      where.push('st.status = ?')
      params.push(status)
    }
    if (filter.serialUnitId !== undefined) {
      // M25-15: the claims about a device, as the claimed device or as its replacement, so
      // lookup by either serial shows the whole story.
      where.push(`(c.serial_unit_id = ? OR EXISTS (
        SELECT 1 FROM warranty_claim_events r
        WHERE r.warranty_claim_id = c.warranty_claim_id AND r.replacement_serial_unit_id = ?))`)
      params.push(filter.serialUnitId, filter.serialUnitId)
    }
    const whereSql = where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''
    const total =
      this.db.get<{ n: number }>(
        `SELECT count(*) AS n FROM warranty_claims c
         JOIN v_warranty_claim_status st ON st.warranty_claim_id = c.warranty_claim_id${whereSql}`,
        params
      )?.n ?? 0
    const items = this.db
      .all<ClaimRow>(
        `${CLAIM_SELECT}${whereSql} ORDER BY c.warranty_claim_id DESC LIMIT ? OFFSET ?`,
        [...params, filter.limit ?? DEFAULT_LIMIT, filter.offset ?? 0]
      )
      .map(toSummary)
    return { items, total }
  }

  private steps(claimId: number): WarrantyClaimStep[] {
    return this.db
      .all<{
        warranty_claim_event_id: number
        event_type: WarrantyClaimStepType
        occurred_at: number
        by_name: string
        approved_by_name: string | null
        service_centre: string | null
        replacement_serial_unit_id: number | null
        replacement_primary: string | null
        replacement_secondary: string | null
        warranty_ends_on: string | null
        note: string | null
      }>(
        `SELECT e.warranty_claim_event_id, e.event_type, e.occurred_at,
                bu.display_name AS by_name, au.display_name AS approved_by_name,
                e.service_centre, e.replacement_serial_unit_id, e.warranty_ends_on, e.note,
                rc.serial_primary AS replacement_primary,
                rc.serial_secondary AS replacement_secondary
         FROM warranty_claim_events e
         JOIN users bu ON bu.user_id = e.by_user_id
         LEFT JOIN v_serial_current rc ON rc.serial_unit_id = e.replacement_serial_unit_id
         LEFT JOIN users au ON au.user_id = e.approved_by_user_id
         WHERE e.warranty_claim_id = ?
         ORDER BY e.warranty_claim_event_id`,
        [claimId]
      )
      .map((r) => ({
        stepId: r.warranty_claim_event_id,
        type: r.event_type,
        occurredAt: r.occurred_at,
        byUserName: r.by_name,
        approvedByUserName: r.approved_by_name,
        serviceCentre: r.service_centre,
        replacementSerialUnitId: r.replacement_serial_unit_id,
        replacementSerial:
          r.replacement_primary === null
            ? null
            : r.replacement_secondary
              ? `${r.replacement_primary} / ${r.replacement_secondary}`
              : r.replacement_primary,
        warrantyEndsOn: r.warranty_ends_on,
        note: r.note
      }))
  }
}
