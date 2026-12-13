import { describe, expect, it } from 'vitest'
import { PERMISSION_CODES, PERMISSION_GROUPS } from '@shared/permissions'
import { useMigratedDb } from '../db/test/testDb'
import { RoleRepository } from './roleRepository'

const clock = { now: () => 0 }

describe('seeded permissions (migration 0003)', () => {
  const getDb = useMigratedDb()

  it('match the shared catalogue exactly, codes and descriptions', () => {
    const rows = getDb().all<{ permission_code: string; description: string }>(
      'SELECT permission_code, description FROM permissions ORDER BY permission_code'
    )
    const catalogue = PERMISSION_GROUPS.flatMap((group) =>
      group.permissions.map((p) => ({ permission_code: p.code, description: p.description }))
    ).sort((a, b) => a.permission_code.localeCompare(b.permission_code))
    expect(rows).toEqual(catalogue)
  })

  it('give administrators every permission', () => {
    expect(new RoleRepository(getDb(), clock).permissionsOf('administrator')).toEqual(
      PERMISSION_CODES
    )
  })

  // The mapping is a product decision (docs/permissions.md). Changing it must
  // be deliberate: update this test together with a new migration.
  it('map the other roles as documented', () => {
    const roles = new RoleRepository(getDb(), clock)
    expect(PERMISSION_CODES.filter((c) => !roles.permissionsOf('manager').includes(c))).toEqual([
      'settings.edit',
      'backup.restore',
      'data.import'
    ])
    expect(roles.permissionsOf('cashier')).toEqual([
      'sale.create',
      'sale.view',
      'discount.apply',
      'quote.manage',
      'customer.view',
      'customer.manage',
      'credit.sell',
      'credit.collect',
      'product.view',
      'inventory.view'
    ])
    expect(roles.permissionsOf('inventory_operator')).toEqual([
      'product.view',
      'product.manage',
      'inventory.view',
      'stock.adjust',
      'purchase.view',
      'purchase.manage',
      'supplier.view',
      'supplier.manage'
    ])
  })

  // R12-05: only managers and administrators may fix serial numbers or sell a
  // device with none. A cashier gets there with a manager's approval.
  it('keep the Electronics permissions with managers and administrators (R12-05)', () => {
    const roles = new RoleRepository(getDb(), clock)
    for (const code of ['serial.edit', 'serial.override'] as const) {
      expect(roles.permissionsOf('administrator')).toContain(code)
      expect(roles.permissionsOf('manager')).toContain(code)
      expect(roles.permissionsOf('cashier')).not.toContain(code)
      expect(roles.permissionsOf('inventory_operator')).not.toContain(code)
    }
  })

  // M25-18 (D3): sending, closing and replacing a warranty claim, and a claim out of
  // warranty, belong to managers and administrators. Anyone who can sell opens a claim.
  it('give the warranty permission to managers and administrators only (M25-18)', () => {
    const roles = new RoleRepository(getDb(), clock)
    expect(PERMISSION_CODES).toContain('warranty.manage')
    expect(roles.permissionsOf('administrator')).toContain('warranty.manage')
    expect(roles.permissionsOf('manager')).toContain('warranty.manage')
    expect(roles.permissionsOf('cashier')).not.toContain('warranty.manage')
    expect(roles.permissionsOf('inventory_operator')).not.toContain('warranty.manage')
  })

  it('keep the restricted operations away from cashiers (FR-012)', () => {
    const cashier = new RoleRepository(getDb(), clock).permissionsOf('cashier')
    for (const code of [
      'discount.override',
      'price.override',
      'stock.adjust',
      'sale.void',
      'sale.reprint',
      'settings.edit',
      'user.manage'
    ] as const) {
      expect(cashier).not.toContain(code)
    }
  })

  it('list roles with their permissions, in a stable order', () => {
    const roles = new RoleRepository(getDb(), clock).list()
    expect(roles.map((r) => r.roleCode)).toEqual([
      'administrator',
      'manager',
      'cashier',
      'inventory_operator'
    ])
    expect(roles[2]?.permissions[0]).toBe('sale.create')
  })
})
