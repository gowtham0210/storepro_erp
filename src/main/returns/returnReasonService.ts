import type { ReturnReason } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { conflict } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { ReturnReasonRepository } from './returnReasonRepository'

/** The reason that must always stay available, so a line always has somewhere to go. */
export const FALLBACK_REASON_CODE = 'other'

/** The store's list of return reasons: add, rename, archive and restore (M16-14). */
export class ReturnReasonService {
  constructor(
    private readonly deps: { db: Database; reasons: ReturnReasonRepository; audit: AuditLog }
  ) {}

  list(actor: Actor): ReturnReason[] {
    assertCan(actor, 'sale.view')
    return this.deps.reasons.list()
  }

  create(actor: Actor, { name }: { name: string }): ReturnReason {
    assertCan(actor, 'settings.edit')
    const { db, reasons, audit } = this.deps
    const code = db.transaction(() => {
      const same = reasons.findByName(name)
      if (same) throw conflict('name', `There is already a reason called “${same.name}”`)
      const created = reasons.freeCode(name)
      reasons.create(created, name)
      audit.change({
        action: 'return_reason.created',
        actor,
        details: { name, code: created }
      })
      return created
    })
    return this.require(code)
  }

  rename(
    actor: Actor,
    { returnReasonCode, name }: { returnReasonCode: string; name: string }
  ): ReturnReason {
    assertCan(actor, 'settings.edit')
    const { db, reasons, audit } = this.deps
    db.transaction(() => {
      const before = this.require(returnReasonCode)
      const same = reasons.findByName(name)
      if (same && same.returnReasonCode !== returnReasonCode) {
        throw conflict('name', `There is already a reason called “${same.name}”`)
      }
      if (before.name === name) return
      reasons.rename(returnReasonCode, name)
      audit.change({
        action: 'return_reason.updated',
        actor,
        details: { name, changes: { name: { from: before.name, to: name } } }
      })
    })
    return this.require(returnReasonCode)
  }

  setActive(
    actor: Actor,
    { returnReasonCode, active }: { returnReasonCode: string; active: boolean }
  ): ReturnReason {
    assertCan(actor, 'settings.edit')
    const { db, reasons, audit } = this.deps
    db.transaction(() => {
      const before = this.require(returnReasonCode)
      if (before.active === active) return
      if (!active && returnReasonCode === FALLBACK_REASON_CODE) {
        throw new AppError(
          'CONFLICT',
          '“Other” stays on the list so every return has a reason to use.'
        )
      }
      reasons.setActive(returnReasonCode, active)
      audit.change({
        action: active ? 'return_reason.restored' : 'return_reason.archived',
        actor,
        details: { name: before.name }
      })
    })
    return this.require(returnReasonCode)
  }

  private require(code: string): ReturnReason {
    const found = this.deps.reasons.find(code)
    if (!found) throw new AppError('NOT_FOUND', 'That reason was not found.')
    return found
  }
}
