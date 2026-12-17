import { beforeEach, describe, expect, it } from 'vitest'
import type { SupplierInput } from '@shared/ipc/contract'
import { TEST_STORE } from '@shared/test/stores'
import type { Testbed } from '../auth/test/testbed'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore } from '../test/store'

const EMPTY: Omit<SupplierInput, 'name'> = {
  contactPerson: null,
  phone: null,
  email: null,
  address: null,
  taxRegistrationNumber: null
}

describe('SupplierService (M15-01)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>

  beforeEach(async () => {
    bed = await setUpStore(getDb())
  })

  const create = (bed_: Testbed, name: string, extra: Partial<SupplierInput> = {}) =>
    bed_.supplierService.create(bed_.actor(), { name, ...EMPTY, ...extra })

  it('adds, lists and finds suppliers, newest details first-class and audited', () => {
    const created = create(bed, 'Sri Balaji Traders', {
      contactPerson: 'Balaji',
      phone: '98400 12345',
      taxRegistrationNumber: '33AAPFU0939F1Z2'
    })
    expect(created).toMatchObject({
      name: 'Sri Balaji Traders',
      contactPerson: 'Balaji',
      active: true,
      documentCount: 0
    })
    create(bed, 'Anand Wholesale')

    const page = bed.supplierService.list(bed.actor())
    expect(page.total).toBe(2)
    expect(page.items.map((s) => s.name)).toEqual(['Anand Wholesale', 'Sri Balaji Traders'])

    expect(bed.supplierService.list(bed.actor(), { search: 'balaji' }).items).toHaveLength(1)
    expect(bed.supplierService.list(bed.actor(), { search: '98400' }).items).toHaveLength(1)
    // Wildcard characters are matched literally.
    expect(bed.supplierService.list(bed.actor(), { search: '%' }).items).toHaveLength(0)

    expect(bed.audit().filter((e) => e.action === 'supplier.created')).toHaveLength(2)
  })

  it('rejects a second supplier with the same name, ignoring case', async () => {
    create(bed, 'Anand Wholesale')
    const error = await rejection(() => create(bed, 'ANAND wholesale'))
    expect(error.code).toBe('CONFLICT')
    expect(error.message).toContain('Anand Wholesale')
  })

  it('records what changed when a supplier is edited, and nothing when it is not', () => {
    const { supplierId } = create(bed, 'Anand Wholesale')
    const actor = bed.actor()
    const before = bed.audit().length

    bed.supplierService.update(actor, { supplierId, name: 'Anand Wholesale', ...EMPTY })
    expect(bed.audit()).toHaveLength(before)

    const updated = bed.supplierService.update(actor, {
      supplierId,
      name: 'Anand Wholesale',
      ...EMPTY,
      phone: '044 2345 6789'
    })
    expect(updated.phone).toBe('044 2345 6789')
    const entry = bed.audit().findLast((e) => e.action === 'supplier.updated')
    expect(JSON.parse(entry?.details ?? '{}')).toMatchObject({
      changes: { phone: { from: null, to: '044 2345 6789' } }
    })
  })

  it('archives and restores suppliers, hiding archived ones by default', async () => {
    const { supplierId } = create(bed, 'Anand Wholesale')
    const actor = bed.actor()

    expect(bed.supplierService.setActive(actor, { supplierId, active: false }).active).toBe(false)
    expect(bed.supplierService.list(actor).items).toHaveLength(0)
    expect(bed.supplierService.list(actor, { status: 'archived' }).items).toHaveLength(1)
    expect(bed.supplierService.list(actor, { status: 'all' }).items).toHaveLength(1)

    const error = await rejection(() => create(bed, 'Anand Wholesale'))
    expect(error.message).toContain('Restore it')

    expect(bed.supplierService.setActive(actor, { supplierId, active: true }).active).toBe(true)
    expect(bed.audit().map((e) => e.action)).toEqual(
      expect.arrayContaining(['supplier.archived', 'supplier.restored'])
    )
  })

  it('lets an inventory operator manage suppliers but not a cashier see them', async () => {
    await bed.signInAs('inventory_operator')
    const { supplierId } = create(bed, 'Anand Wholesale')
    expect(bed.supplierService.list(bed.actor()).items).toHaveLength(1)

    await bed.signInAs('cashier')
    expect((await rejection(() => bed.supplierService.list(bed.actor()))).code).toBe('FORBIDDEN')
    expect((await rejection(() => create(bed, 'Rogue'))).code).toBe('FORBIDDEN')
    expect(
      (
        await rejection(() =>
          bed.supplierService.setActive(bed.actor(), { supplierId, active: false })
        )
      ).code
    ).toBe('FORBIDDEN')
  })

  it('cleans and checks a GSTIN on create and update, while keeping null and letting bad stored numbers be archived or cleared', async () => {
    const actor = bed.actor()
    const before = bed.supplierService.list(actor).items.length
    const badMessage = 'This GSTIN has a typing mistake: its last character does not match'

    const createErr = await rejection(() =>
      create(bed, 'Bad Supplier', { taxRegistrationNumber: '33AAPFU0939F1Z3' })
    )
    expect(createErr.code).toBe('VALIDATION_FAILED')
    expect(createErr.details).toEqual([{ path: 'taxRegistrationNumber', message: badMessage }])
    expect(bed.supplierService.list(actor).items).toHaveLength(before)

    const clean = create(bed, 'Clean Traders', { taxRegistrationNumber: ' 33aapfu0939f1z2 ' })
    expect(clean.taxRegistrationNumber).toBe('33AAPFU0939F1Z2')

    const plain = create(bed, 'Plain Farm', { taxRegistrationNumber: null })
    expect(plain.taxRegistrationNumber).toBeNull()

    const updateErr = await rejection(() =>
      bed.supplierService.update(actor, {
        supplierId: plain.supplierId,
        name: 'Plain Farm',
        ...EMPTY,
        taxRegistrationNumber: '33AAPFU0939F1Z3'
      })
    )
    expect(updateErr.code).toBe('VALIDATION_FAILED')
    expect(updateErr.details).toEqual([{ path: 'taxRegistrationNumber', message: badMessage }])
    expect(bed.supplierRepository.find(plain.supplierId)?.taxRegistrationNumber).toBeNull()

    // An existing supplier written directly with a bad GSTIN can be archived and cleared, not edited as-is.
    const storedId = bed.supplierRepository.create({
      name: 'Legacy Supply',
      ...EMPTY,
      taxRegistrationNumber: '33AAPFU0939F1Z3'
    })
    const blocked = await rejection(() =>
      bed.supplierService.update(actor, {
        supplierId: storedId,
        name: 'Legacy Supply',
        ...EMPTY,
        phone: '98400 00000',
        taxRegistrationNumber: '33AAPFU0939F1Z3'
      })
    )
    expect(blocked.code).toBe('VALIDATION_FAILED')
    expect(blocked.details).toEqual([{ path: 'taxRegistrationNumber', message: badMessage }])
    expect(bed.supplierRepository.find(storedId)?.phone).toBeNull()

    expect(
      bed.supplierService.setActive(actor, { supplierId: storedId, active: false }).active
    ).toBe(false)
    const cleared = bed.supplierService.update(actor, {
      supplierId: storedId,
      name: 'Legacy Supply',
      ...EMPTY,
      taxRegistrationNumber: null
    })
    expect(cleared.taxRegistrationNumber).toBeNull()
  })
})

describe('SupplierService without GST (M15-01)', () => {
  const getDb = useMigratedDb()

  it('keeps any tax registration number as typed when the store has no GSTIN', async () => {
    const bed = await setUpStore(getDb(), { ...TEST_STORE, taxRegistrationNumber: null })
    const saved = bed.supplierService.create(bed.actor(), {
      name: 'Overseas Wholesale',
      ...EMPTY,
      taxRegistrationNumber: 'VAT-123'
    })
    expect(saved.taxRegistrationNumber).toBe('VAT-123')
  })
})
