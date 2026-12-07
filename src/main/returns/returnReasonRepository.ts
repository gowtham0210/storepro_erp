import type { ReturnReason } from '@shared/ipc/contract'
import { Repository } from '../db/repository'

interface Row {
  return_reason_code: string
  name: string
  sort_order: number
  active: number
  in_use: number
}

const SELECT = `SELECT r.return_reason_code, r.name, r.sort_order, r.active,
  (EXISTS (SELECT 1 FROM sale_return_items i WHERE i.return_reason_code = r.return_reason_code)
   OR EXISTS (SELECT 1 FROM no_invoice_return_items n WHERE n.return_reason_code = r.return_reason_code)
  ) AS in_use
  FROM return_reasons r`

function toReason(row: Row): ReturnReason {
  return {
    returnReasonCode: row.return_reason_code,
    name: row.name,
    sortOrder: row.sort_order,
    active: row.active === 1,
    inUse: row.in_use === 1
  }
}

/** The store's list of reasons a return can be for (M16-14). */
export class ReturnReasonRepository extends Repository {
  list(options: { activeOnly?: boolean } = {}): ReturnReason[] {
    return this.db
      .all<Row>(
        `${SELECT} ${options.activeOnly ? 'WHERE r.active = 1' : ''} ORDER BY r.sort_order, r.name`
      )
      .map(toReason)
  }

  find(code: string): ReturnReason | null {
    const row = this.db.get<Row>(`${SELECT} WHERE r.return_reason_code = ?`, [code])
    return row ? toReason(row) : null
  }

  findByName(name: string): ReturnReason | null {
    const row = this.db.get<Row>(`${SELECT} WHERE r.name = ? COLLATE NOCASE`, [name])
    return row ? toReason(row) : null
  }

  /** A free code made from the name: "Wrong colour" becomes `wrong_colour`. */
  freeCode(name: string): string {
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .replace(/^[0-9_]+/, '')
        .slice(0, 34) || 'reason'
    let code = base
    for (let n = 2; this.find(code) !== null; n++) code = `${base}_${n}`
    return code
  }

  create(code: string, name: string): void {
    const next = this.db.get<{ next: number }>(
      'SELECT coalesce(max(sort_order), 0) + 1 AS next FROM return_reasons'
    )
    this.db.run(
      'INSERT INTO return_reasons (return_reason_code, name, sort_order) VALUES (?, ?, ?)',
      [code, name, next?.next ?? 1]
    )
  }

  rename(code: string, name: string): void {
    this.db.run('UPDATE return_reasons SET name = ? WHERE return_reason_code = ?', [name, code])
  }

  setActive(code: string, active: boolean): void {
    this.db.run('UPDATE return_reasons SET active = ? WHERE return_reason_code = ?', [
      active ? 1 : 0,
      code
    ])
  }
}
