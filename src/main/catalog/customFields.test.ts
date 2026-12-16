import { describe, expect, it } from 'vitest'
import {
  fieldName,
  fieldValue,
  newProductSchema,
  productUpdateSchema
} from '@shared/schemas/catalog'
import { OWNER } from '../auth/test/testbed'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

describe('custom product fields (Task 2.3)', () => {
  const getDb = useMigratedDb()

  async function store() {
    const bed = await setUpStore(getDb())
    const gst5 = taxClassId(bed, 'GST 5%')
    return { bed, gst5 }
  }

  it('lists active fields first in position order, then switched-off fields', async () => {
    const { bed } = await store()
    const brand = bed.catalogService.createField(bed.actor(), { name: 'Brand' })
    const material = bed.catalogService.createField(bed.actor(), { name: 'Material' })
    const shade = bed.catalogService.createField(bed.actor(), { name: 'Shade' })

    bed.catalogService.setFieldActive(bed.actor(), {
      productFieldId: material.productFieldId,
      active: false
    })
    bed.catalogService.renameField(bed.actor(), {
      productFieldId: brand.productFieldId,
      name: 'Make'
    })

    expect(bed.catalogService.listFields(bed.actor())).toEqual([
      { productFieldId: brand.productFieldId, name: 'Make', active: true },
      { productFieldId: shade.productFieldId, name: 'Shade', active: true },
      { productFieldId: material.productFieldId, name: 'Material', active: false }
    ])

    bed.catalogService.setFieldActive(bed.actor(), {
      productFieldId: material.productFieldId,
      active: true
    })
    expect(bed.catalogService.listFields(bed.actor())).toEqual([
      { productFieldId: brand.productFieldId, name: 'Make', active: true },
      { productFieldId: material.productFieldId, name: 'Material', active: true },
      { productFieldId: shade.productFieldId, name: 'Shade', active: true }
    ])
  })

  it('refuses a 7th active field, allows one after switching off, and refuses switching on a 7th', async () => {
    const { bed } = await store()
    const fields = ['Brand', 'Material', 'Shade', 'Size', 'Origin', 'Grade'].map((name) =>
      bed.catalogService.createField(bed.actor(), { name })
    )
    const second = fields[1]
    if (!second) throw new Error('missing field')

    expect(
      await rejection(() => bed.catalogService.createField(bed.actor(), { name: 'Author' }))
    ).toMatchObject({
      code: 'CONFLICT',
      message: 'A shop can have at most 6 fields. Switch one off first.'
    })

    bed.catalogService.setFieldActive(bed.actor(), {
      productFieldId: second.productFieldId,
      active: false
    })
    const seventh = bed.catalogService.createField(bed.actor(), { name: 'Author' })
    expect(seventh.active).toBe(true)

    expect(
      await rejection(() =>
        bed.catalogService.setFieldActive(bed.actor(), {
          productFieldId: second.productFieldId,
          active: true
        })
      )
    ).toMatchObject({
      code: 'CONFLICT',
      message: 'A shop can have at most 6 fields. Switch one off first.'
    })
    expect(
      bed.catalogService
        .listFields(bed.actor())
        .find((f) => f.productFieldId === second.productFieldId)?.active
    ).toBe(false)
  })

  it('refuses duplicate field names regardless of case, including switched-off fields', async () => {
    const { bed } = await store()
    const brand = bed.catalogService.createField(bed.actor(), { name: 'Brand' })
    const origin = bed.catalogService.createField(bed.actor(), { name: 'Origin' })

    expect(
      await rejection(() => bed.catalogService.createField(bed.actor(), { name: 'brand' }))
    ).toMatchObject({
      code: 'CONFLICT',
      details: [{ path: 'name', message: 'There is already a field called “Brand”' }]
    })

    expect(
      await rejection(() =>
        bed.catalogService.renameField(bed.actor(), {
          productFieldId: origin.productFieldId,
          name: 'BRAND'
        })
      )
    ).toMatchObject({
      code: 'CONFLICT',
      details: [{ path: 'name', message: 'There is already a field called “Brand”' }]
    })

    bed.catalogService.setFieldActive(bed.actor(), {
      productFieldId: brand.productFieldId,
      active: false
    })

    expect(
      await rejection(() => bed.catalogService.createField(bed.actor(), { name: 'BRAND' }))
    ).toMatchObject({
      code: 'CONFLICT',
      details: [
        {
          path: 'name',
          message: 'There is a field called “Brand” that is switched off. Switch it on instead.'
        }
      ]
    })

    // Renaming a field only by letter case is allowed.
    expect(
      bed.catalogService.renameField(bed.actor(), {
        productFieldId: brand.productFieldId,
        name: 'brand'
      }).name
    ).toBe('brand')
  })

  it('audits field creation, rename, switch off and switch on with exact details', async () => {
    const { bed } = await store()
    const field = bed.catalogService.createField(bed.actor(), { name: 'Brand' })
    bed.catalogService.renameField(bed.actor(), {
      productFieldId: field.productFieldId,
      name: 'Make'
    })
    bed.catalogService.renameField(bed.actor(), {
      productFieldId: field.productFieldId,
      name: 'Make'
    })
    bed.catalogService.setFieldActive(bed.actor(), {
      productFieldId: field.productFieldId,
      active: false
    })
    bed.catalogService.setFieldActive(bed.actor(), {
      productFieldId: field.productFieldId,
      active: false
    })
    bed.catalogService.setFieldActive(bed.actor(), {
      productFieldId: field.productFieldId,
      active: true
    })

    const entries = bed.audit().slice(-4)
    expect(entries.map((entry) => entry.action)).toEqual([
      'product_field.created',
      'product_field.updated',
      'product_field.archived',
      'product_field.restored'
    ])
    expect(entries.map((entry) => entry.entity_id)).toEqual([
      field.productFieldId,
      field.productFieldId,
      field.productFieldId,
      field.productFieldId
    ])
    expect(entries.map((entry) => JSON.parse(entry.details ?? '{}'))).toEqual([
      { name: 'Brand' },
      { changes: { name: { from: 'Brand', to: 'Make' } } },
      { name: 'Make' },
      { name: 'Make' }
    ])
  })

  it('lets a cashier list fields and refuses changes', async () => {
    const { bed } = await store()
    const brand = bed.catalogService.createField(bed.actor(), { name: 'Brand' })
    await bed.signInAs('cashier')

    expect(bed.catalogService.listFields(bed.actor())).toEqual([brand])
    expect(
      await rejection(() => bed.catalogService.createField(bed.actor(), { name: 'Shade' }))
    ).toMatchObject({ code: 'FORBIDDEN' })
    expect(
      await rejection(() =>
        bed.catalogService.renameField(bed.actor(), {
          productFieldId: brand.productFieldId,
          name: 'Make'
        })
      )
    ).toMatchObject({ code: 'FORBIDDEN' })
    expect(
      await rejection(() =>
        bed.catalogService.setFieldActive(bed.actor(), {
          productFieldId: brand.productFieldId,
          active: false
        })
      )
    ).toMatchObject({ code: 'FORBIDDEN' })
  })

  it('saves, trims, clears and preserves custom values across create and update', async () => {
    const { bed, gst5 } = await store()
    const brand = bed.catalogService.createField(bed.actor(), { name: 'Brand' })
    const material = bed.catalogService.createField(bed.actor(), { name: 'Material' })
    const origin = bed.catalogService.createField(bed.actor(), { name: 'Origin' })

    const base = {
      name: 'Kurta',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true
    }

    const created = bed.productService.create(bed.actor(), {
      ...base,
      customValues: [
        { productFieldId: material.productFieldId, value: '  Cotton  ' },
        { productFieldId: brand.productFieldId, value: '  FabIndia ' }
      ],
      variants: [variant({ sku: 'KURTA-1' })]
    })
    expect(created.customValues).toEqual([
      { productFieldId: brand.productFieldId, name: 'Brand', value: 'FabIndia' },
      { productFieldId: material.productFieldId, name: 'Material', value: 'Cotton' }
    ])
    expect(bed.productService.get(bed.actor(), { productId: created.productId })).toEqual(created)

    // Leaving customValues out keeps them and records no audit entry.
    const auditBeforeOmitted = bed.audit().length
    const afterOmitted = bed.productService.update(bed.actor(), {
      productId: created.productId,
      ...base
    })
    expect(afterOmitted.customValues).toEqual(created.customValues)
    expect(bed.audit().length).toBe(auditBeforeOmitted)

    // Updating Material and setting Origin keeps unlisted Brand intact.
    const afterPartial = bed.productService.update(bed.actor(), {
      productId: created.productId,
      ...base,
      customValues: [
        { productFieldId: material.productFieldId, value: '  Linen  ' },
        { productFieldId: origin.productFieldId, value: 'India' }
      ]
    })
    expect(afterPartial.customValues).toEqual([
      { productFieldId: brand.productFieldId, name: 'Brand', value: 'FabIndia' },
      { productFieldId: material.productFieldId, name: 'Material', value: 'Linen' },
      { productFieldId: origin.productFieldId, name: 'Origin', value: 'India' }
    ])

    // Saving the same custom value again is a no-op.
    const auditBeforeNoop = bed.audit().length
    bed.productService.update(bed.actor(), {
      productId: created.productId,
      ...base,
      customValues: [{ productFieldId: material.productFieldId, value: 'Linen' }]
    })
    expect(bed.audit().length).toBe(auditBeforeNoop)

    // Clearing with null or empty string removes those values while keeping unlisted ones.
    const afterCleared = bed.productService.update(bed.actor(), {
      productId: created.productId,
      ...base,
      customValues: [
        { productFieldId: brand.productFieldId, value: null },
        { productFieldId: origin.productFieldId, value: '   ' }
      ]
    })
    expect(afterCleared.customValues).toEqual([
      { productFieldId: material.productFieldId, name: 'Material', value: 'Linen' }
    ])
  })

  it('refuses unknown and switched-off fields with nothing saved', async () => {
    const { bed, gst5 } = await store()
    const brand = bed.catalogService.createField(bed.actor(), { name: 'Brand' })
    const material = bed.catalogService.createField(bed.actor(), { name: 'Material' })
    bed.catalogService.setFieldActive(bed.actor(), {
      productFieldId: material.productFieldId,
      active: false
    })

    const base = {
      name: 'Soap',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true
    }
    const existing = bed.productService.create(bed.actor(), {
      ...base,
      customValues: [{ productFieldId: brand.productFieldId, value: 'Pears' }],
      variants: [variant({ sku: 'SOAP-1' })]
    })
    const auditCountBefore = bed.audit().length

    for (const badId of [999, material.productFieldId]) {
      expect(
        await rejection(() =>
          bed.productService.create(bed.actor(), {
            ...base,
            name: 'Shampoo',
            customValues: [{ productFieldId: badId, value: 'Dove' }],
            variants: [variant({ sku: 'SHAM-1' })]
          })
        )
      ).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: [{ path: 'customValues', message: 'Choose one of the shop’s fields' }]
      })

      expect(
        await rejection(() =>
          bed.productService.update(bed.actor(), {
            ...base,
            productId: existing.productId,
            name: 'Renamed Soap',
            customValues: [{ productFieldId: badId, value: 'Dove' }]
          })
        )
      ).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: [{ path: 'customValues', message: 'Choose one of the shop’s fields' }]
      })
    }

    expect(bed.productService.list(bed.actor(), {}).total).toBe(1)
    expect(bed.productService.get(bed.actor(), { productId: existing.productId })).toMatchObject({
      name: 'Soap',
      customValues: [{ productFieldId: brand.productFieldId, name: 'Brand', value: 'Pears' }]
    })
    expect(bed.audit().length).toBe(auditCountBefore)
  })

  it('audits product custom values and disambiguates fields named like standard keys', async () => {
    const { bed, gst5 } = await store()
    const brand = bed.catalogService.createField(bed.actor(), { name: 'Brand' })
    const nameField = bed.catalogService.createField(bed.actor(), { name: 'name' })

    const base = {
      name: 'Shirt',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true
    }

    const shirt = bed.productService.create(bed.actor(), {
      ...base,
      customValues: [
        { productFieldId: brand.productFieldId, value: 'Allen Solly' },
        { productFieldId: nameField.productFieldId, value: 'Classic' }
      ],
      variants: [variant({ sku: 'SHIRT-1' })]
    })

    expect(bed.audit().at(-1)).toMatchObject({
      action: 'product.created',
      entity_id: shirt.productId
    })
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}')).toEqual({
      name: 'Shirt',
      items: ['Shirt at ₹45.00'],
      fields: { Brand: 'Allen Solly', name: 'Classic' }
    })

    // Updating only custom values must save and audit.
    bed.productService.update(bed.actor(), {
      productId: shirt.productId,
      ...base,
      customValues: [
        { productFieldId: brand.productFieldId, value: 'Van Heusen' },
        { productFieldId: nameField.productFieldId, value: null }
      ]
    })
    expect(bed.audit().at(-1)).toMatchObject({
      action: 'product.updated',
      entity_id: shirt.productId
    })
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}')).toEqual({
      name: 'Shirt',
      changes: {
        'field “Brand”': { from: 'Allen Solly', to: 'Van Heusen' },
        'field “name”': { from: 'Classic', to: null }
      }
    })

    // Updating both the product name and the custom field called "name" keeps both distinct.
    bed.productService.update(bed.actor(), {
      productId: shirt.productId,
      ...base,
      name: 'Formal Shirt',
      customValues: [{ productFieldId: nameField.productFieldId, value: 'Slim' }]
    })
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}')).toEqual({
      name: 'Formal Shirt',
      changes: {
        name: { from: 'Shirt', to: 'Formal Shirt' },
        'field “name”': { from: null, to: 'Slim' }
      }
    })

    // Creating a product with only null custom values omits `fields` from product.created.
    bed.productService.create(bed.actor(), {
      ...base,
      name: 'Cap',
      customValues: [{ productFieldId: brand.productFieldId, value: null }],
      variants: [variant({ sku: 'CAP-1' })]
    })
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}')).toEqual({
      name: 'Cap',
      items: ['Cap at ₹45.00']
    })
  })

  it('indexes custom values for all pack sizes in search and drops them on clear', async () => {
    const { bed, gst5 } = await store()
    const brand = bed.catalogService.createField(bed.actor(), { name: 'Brand' })

    const base = {
      name: 'Basmati Rice',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true
    }
    const rice = bed.productService.create(bed.actor(), {
      ...base,
      customValues: [{ productFieldId: brand.productFieldId, value: 'Daawat' }],
      variants: [
        variant({ variantName: '1 kg', sku: 'RICE-1' }),
        variant({ variantName: '5 kg', sku: 'RICE-5' })
      ]
    })

    expect(
      bed.productService.search(bed.actor(), { query: 'daaw' }).map((item) => item.name)
    ).toEqual(['Basmati Rice 1 kg', 'Basmati Rice 5 kg'])
    expect(bed.productService.list(bed.actor(), { search: 'daaw' }).total).toBe(2)

    bed.productService.update(bed.actor(), {
      productId: rice.productId,
      ...base,
      customValues: [{ productFieldId: brand.productFieldId, value: null }]
    })

    expect(bed.productService.search(bed.actor(), { query: 'daaw' })).toEqual([])
    expect(bed.productService.list(bed.actor(), { search: 'daaw' }).total).toBe(0)
  })

  it('hides switched-off field values from get() and search and brings them back', async () => {
    const { bed, gst5 } = await store()
    const brand = bed.catalogService.createField(bed.actor(), { name: 'Brand' })
    const material = bed.catalogService.createField(bed.actor(), { name: 'Material' })

    const base = {
      name: 'Towel',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true
    }
    const towel = bed.productService.create(bed.actor(), {
      ...base,
      customValues: [
        { productFieldId: brand.productFieldId, value: 'Bombay Dyeing' },
        { productFieldId: material.productFieldId, value: 'Terry' }
      ],
      variants: [variant({ sku: 'TOWEL-1' })]
    })

    bed.catalogService.setFieldActive(bed.actor(), {
      productFieldId: brand.productFieldId,
      active: false
    })

    expect(
      bed.productService.get(bed.actor(), { productId: towel.productId }).customValues
    ).toEqual([{ productFieldId: material.productFieldId, name: 'Material', value: 'Terry' }])
    expect(bed.productService.search(bed.actor(), { query: 'bombay' })).toEqual([])

    bed.productService.update(bed.actor(), {
      productId: towel.productId,
      ...base,
      customValues: [{ productFieldId: material.productFieldId, value: 'Bamboo' }]
    })
    expect(
      bed.productService.get(bed.actor(), { productId: towel.productId }).customValues
    ).toEqual([{ productFieldId: material.productFieldId, name: 'Material', value: 'Bamboo' }])

    bed.catalogService.setFieldActive(bed.actor(), {
      productFieldId: brand.productFieldId,
      active: true
    })
    expect(
      bed.productService.get(bed.actor(), { productId: towel.productId }).customValues
    ).toEqual([
      { productFieldId: brand.productFieldId, name: 'Brand', value: 'Bombay Dyeing' },
      { productFieldId: material.productFieldId, name: 'Material', value: 'Bamboo' }
    ])
    expect(
      bed.productService.search(bed.actor(), { query: 'bombay' }).map((item) => item.name)
    ).toEqual(['Towel'])
  })

  it('enforces schema limits and IPC validation for custom fields and values', async () => {
    expect(fieldName.parse('  Brand  ')).toBe('Brand')
    expect(fieldName.safeParse('   ').success).toBe(false)
    expect(fieldName.safeParse('A'.repeat(30)).success).toBe(true)
    expect(fieldName.safeParse('A'.repeat(31)).success).toBe(false)

    expect(fieldValue.parse('  Acme  ')).toBe('Acme')
    expect(fieldValue.parse('   ')).toBeNull()
    expect(fieldValue.parse('')).toBeNull()
    expect(fieldValue.parse(null)).toBeNull()
    expect(fieldValue.safeParse('A'.repeat(80)).success).toBe(true)
    expect(fieldValue.safeParse('A'.repeat(81)).success).toBe(false)

    const validProduct = {
      name: 'Pen',
      categoryId: null,
      taxClassId: 1,
      hsnCode: null,
      tracksInventory: true,
      variants: [variant()]
    }

    expect(
      newProductSchema.safeParse({
        ...validProduct,
        customValues: [{ productFieldId: 1, value: 'A'.repeat(81) }]
      }).success
    ).toBe(false)

    expect(
      newProductSchema.safeParse({
        ...validProduct,
        customValues: [
          { productFieldId: 1, value: 'Reynolds' },
          { productFieldId: 1, value: 'Parker' }
        ]
      }).success
    ).toBe(false)

    expect(
      productUpdateSchema.safeParse({
        productId: 1,
        ...validProduct,
        customValues: [
          { productFieldId: 1, value: 'Reynolds' },
          { productFieldId: 1, value: 'Parker' }
        ]
      }).success
    ).toBe(false)

    const bed = await setUpStore(getDb())
    const ipc = createRealIpc(bed)
    await ipc.invoke('auth:sign-in', { username: OWNER.username, password: OWNER.password })
    const gst5 = taxClassId(bed, 'GST 5%')

    const createdField = await ipc.invoke('catalog:create-field', { name: '  Brand  ' })
    expect(createdField.name).toBe('Brand')

    const createdProduct = await ipc.invoke('products:create', {
      name: 'Pen',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      customValues: [{ productFieldId: createdField.productFieldId, value: '  Reynolds  ' }],
      variants: [variant()]
    })
    expect(createdProduct.customValues).toEqual([
      { productFieldId: createdField.productFieldId, name: 'Brand', value: 'Reynolds' }
    ])

    const duplicateResult = await ipc.send('products:update', {
      productId: createdProduct.productId,
      name: 'Pen',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      customValues: [
        { productFieldId: createdField.productFieldId, value: 'A' },
        { productFieldId: createdField.productFieldId, value: 'B' }
      ]
    })
    expect(duplicateResult).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } })

    const overlongResult = await ipc.send('products:update', {
      productId: createdProduct.productId,
      name: 'Pen',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      customValues: [{ productFieldId: createdField.productFieldId, value: 'A'.repeat(81) }]
    })
    expect(overlongResult).toMatchObject({ ok: false, error: { code: 'VALIDATION_FAILED' } })
  })
})
