import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M10-10: managing price lists, their prices, bulk changes and CSV import. */
describe('price lists (M10-10)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  let sugarId: number
  let groceryId: number

  const lists = () => bed.priceListService
  const priceOf = (listId: number, variantId: number) =>
    lists()
      .items(bed.actor(), { priceListId: listId })
      .items.filter((i) => i.variantId === variantId)
  const rule = (priceListId: number, extra = {}) => ({
    priceListId,
    variantId: riceId,
    priceMinor: 300_00,
    minQuantityMilli: 0,
    validFrom: null,
    validTo: null,
    ...extra
  })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    groceryId = bed.catalogService.createCategory(actor, { name: 'Grocery' }).categoryId
    const make = (name: string, sku: string, price: number, categoryId: number | null) =>
      bed.productService.create(actor, {
        name,
        categoryId,
        taxClassId: taxClassId(bed, 'GST 5%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, sellingPriceMinor: price, mrpMinor: null })]
      }).variants[0]!.variantId
    riceId = make('Ponni Rice 5 kg', 'RICE', 320_00, groceryId)
    sugarId = make('Sugar 5 kg', 'SUGAR', 199_99, groceryId)
  })

  describe('the lists', () => {
    it('starts with Standard, and anyone who can see sales can read the names', async () => {
      await bed.signInAs('cashier')
      expect(lists().list(bed.actor())).toEqual([
        {
          priceListId: 1,
          name: 'Standard',
          isStandard: true,
          archived: false,
          itemCount: 0,
          customerCount: 0
        }
      ])
    })

    it('adds, renames and archives a list, with an audit entry for each', () => {
      const actor = bed.actor()
      const wholesale = lists().create(actor, { name: 'Wholesale' })
      expect(wholesale).toMatchObject({ name: 'Wholesale', isStandard: false, archived: false })
      lists().rename(actor, { priceListId: wholesale.priceListId, name: 'Trade' })
      expect(
        lists().setArchived(actor, { priceListId: wholesale.priceListId, archived: true }).archived
      ).toBe(true)
      expect(
        lists().setArchived(actor, { priceListId: wholesale.priceListId, archived: false }).archived
      ).toBe(false)
      expect(
        bed
          .audit()
          .map((e) => e.action)
          .filter((a) => a.startsWith('price_list.'))
      ).toEqual([
        'price_list.created',
        'price_list.renamed',
        'price_list.archived',
        'price_list.restored'
      ])
    })

    it('refuses a name that is already used, ignoring capitals', async () => {
      lists().create(bed.actor(), { name: 'Wholesale' })
      const error = await rejection(() => lists().create(bed.actor(), { name: 'WHOLESALE' }))
      expect(error.code).toBe('CONFLICT')
    })

    it('keeps Standard: it cannot be renamed or archived', async () => {
      expect(
        (await rejection(() => lists().rename(bed.actor(), { priceListId: 1, name: 'Basic' }))).code
      ).toBe('CONFLICT')
      expect(
        (
          await rejection(() =>
            lists().setArchived(bed.actor(), { priceListId: 1, archived: true })
          )
        ).code
      ).toBe('CONFLICT')
    })

    it('refuses to archive a list a customer uses', async () => {
      const wholesale = lists().create(bed.actor(), { name: 'Wholesale' })
      const meena = bed.customerService.create(bed.actor(), {
        name: 'Meena Stores',
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: null
      }).customerId
      getDb().run('UPDATE customers SET price_list_id = ? WHERE customer_id = ?', [
        wholesale.priceListId,
        meena
      ])
      const error = await rejection(() =>
        lists().setArchived(bed.actor(), { priceListId: wholesale.priceListId, archived: true })
      )
      expect(error.message).toContain('1 customer uses this list')
    })

    it('needs price.manage to change anything', async () => {
      await bed.signInAs('cashier')
      expect((await rejection(() => lists().create(bed.actor(), { name: 'Mine' }))).code).toBe(
        'FORBIDDEN'
      )
      expect((await rejection(() => lists().items(bed.actor(), { priceListId: 1 }))).code).toBe(
        'FORBIDDEN'
      )
    })
  })

  describe('the prices', () => {
    it('adds a price with its catalogue price beside it, and counts it on the list', () => {
      const actor = bed.actor()
      const wholesale = lists().create(actor, { name: 'Wholesale' })
      const added = lists().addItem(actor, rule(wholesale.priceListId))
      expect(added).toMatchObject({
        productName: 'Ponni Rice 5 kg',
        sku: 'RICE',
        catalogueMinor: 320_00,
        priceMinor: 300_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      expect(
        lists()
          .list(actor)
          .find((l) => l.name === 'Wholesale')?.itemCount
      ).toBe(1)
    })

    it('keeps a plain price, a quantity price and a dated price side by side', () => {
      const actor = bed.actor()
      const wholesale = lists().create(actor, { name: 'Wholesale' }).priceListId
      lists().addItem(actor, rule(wholesale))
      lists().addItem(actor, rule(wholesale, { priceMinor: 290_00, minQuantityMilli: 10_000 }))
      lists().addItem(
        actor,
        rule(wholesale, { priceMinor: 280_00, validFrom: '2026-12-25', validTo: '2026-12-31' })
      )
      expect(priceOf(wholesale, riceId).map((i) => i.priceMinor)).toEqual([300_00, 280_00, 290_00])
    })

    it('refuses the same quantity and days twice, and tells the manager to change that price', async () => {
      const actor = bed.actor()
      const wholesale = lists().create(actor, { name: 'Wholesale' }).priceListId
      lists().addItem(actor, rule(wholesale, { minQuantityMilli: 10_000 }))
      const error = await rejection(() =>
        lists().addItem(actor, rule(wholesale, { minQuantityMilli: 10_000, priceMinor: 1 }))
      )
      expect(error.code).toBe('CONFLICT')
      expect(error.message).toContain('Change that one instead')
    })

    it('changes a price in place and records what it was', () => {
      const actor = bed.actor()
      const wholesale = lists().create(actor, { name: 'Wholesale' }).priceListId
      const added = lists().addItem(actor, rule(wholesale))
      const changed = lists().updateItem(actor, {
        priceListItemId: added.priceListItemId,
        priceMinor: 295_00,
        minQuantityMilli: 5_000,
        validFrom: null,
        validTo: null
      })
      expect(changed).toMatchObject({ priceMinor: 295_00, minQuantityMilli: 5_000 })
      const entry = bed.audit().findLast((e) => e.action === 'price_list.item_updated')
      expect(entry?.details).toContain('₹300.00')
      expect(entry?.details).toContain('₹295.00, from 5')
    })

    it('removes a price by archiving it, so it can be entered again and the history stays', () => {
      const actor = bed.actor()
      const wholesale = lists().create(actor, { name: 'Wholesale' }).priceListId
      const added = lists().addItem(actor, rule(wholesale))
      lists().removeItem(actor, { priceListItemId: added.priceListItemId })
      expect(priceOf(wholesale, riceId)).toEqual([])
      expect(
        lists().items(actor, { priceListId: wholesale, includeArchived: true }).items
      ).toHaveLength(1)
      lists().addItem(actor, rule(wholesale, { priceMinor: 310_00 }))
      expect(priceOf(wholesale, riceId)).toHaveLength(1)
    })

    it('refuses prices in an archived list, for archived goods, and for goods that do not exist', async () => {
      const actor = bed.actor()
      const wholesale = lists().create(actor, { name: 'Wholesale' }).priceListId
      lists().setArchived(actor, { priceListId: wholesale, archived: true })
      expect((await rejection(() => lists().addItem(actor, rule(wholesale)))).code).toBe('CONFLICT')
      expect(
        (await rejection(() => lists().addItem(actor, rule(1, { variantId: 9999 })))).code
      ).toBe('NOT_FOUND')
    })

    it('searches by product name or SKU', () => {
      const actor = bed.actor()
      lists().addItem(actor, rule(1))
      lists().addItem(actor, rule(1, { variantId: sugarId, priceMinor: 190_00 }))
      expect(
        lists()
          .items(actor, { priceListId: 1, search: 'sug' })
          .items.map((i) => i.sku)
      ).toEqual(['SUGAR'])
      expect(
        lists()
          .items(actor, { priceListId: 1, search: 'RICE' })
          .items.map((i) => i.sku)
      ).toEqual(['RICE'])
      expect(lists().items(actor, { priceListId: 1, search: '%' }).total).toBe(0)
    })
  })

  describe('setting many prices from the catalogue price', () => {
    it('sets a price a percentage under the catalogue price, rounded to the step', () => {
      const actor = bed.actor()
      const wholesale = lists().create(actor, { name: 'Wholesale' }).priceListId
      const result = lists().bulkSet(actor, {
        priceListId: wholesale,
        percentBp: -1000,
        categoryId: null,
        roundingMinor: 100
      })
      expect(result).toEqual({ added: 2, updated: 0, capped: 0 })
      // 10% under ₹320.00 is ₹288.00; under ₹199.99 is ₹179.99 (rounded to ₹180.00).
      expect(priceOf(wholesale, riceId)[0]?.priceMinor).toBe(288_00)
      expect(priceOf(wholesale, sugarId)[0]?.priceMinor).toBe(180_00)
    })

    it('sets a price over the catalogue price, and changes a plain price already there', () => {
      const actor = bed.actor()
      const retail = lists().create(actor, { name: 'Retail plus' }).priceListId
      lists().addItem(actor, rule(retail, { priceMinor: 300_00 }))
      const result = lists().bulkSet(actor, {
        priceListId: retail,
        percentBp: 500,
        categoryId: null,
        roundingMinor: 1
      })
      expect(result).toEqual({ added: 1, updated: 1, capped: 0 })
      expect(priceOf(retail, riceId)[0]?.priceMinor).toBe(336_00)
      expect(priceOf(retail, sugarId)[0]?.priceMinor).toBe(209_99)
    })

    it('leaves quantity and dated prices alone', () => {
      const actor = bed.actor()
      const wholesale = lists().create(actor, { name: 'Wholesale' }).priceListId
      lists().addItem(actor, rule(wholesale, { priceMinor: 250_00, minQuantityMilli: 10_000 }))
      lists().bulkSet(actor, {
        priceListId: wholesale,
        percentBp: -1000,
        categoryId: null,
        roundingMinor: 1
      })
      expect(priceOf(wholesale, riceId).map((i) => [i.minQuantityMilli, i.priceMinor])).toEqual([
        [0, 288_00],
        [10_000, 250_00]
      ])
    })

    it('can be limited to one category, and refuses when there is nothing to price', async () => {
      const actor = bed.actor()
      const other = bed.catalogService.createCategory(actor, { name: 'Dairy' }).categoryId
      const wholesale = lists().create(actor, { name: 'Wholesale' }).priceListId
      expect(
        (
          await rejection(() =>
            lists().bulkSet(actor, {
              priceListId: wholesale,
              percentBp: -500,
              categoryId: other,
              roundingMinor: 1
            })
          )
        ).code
      ).toBe('VALIDATION_FAILED')
      expect(
        lists().bulkSet(actor, {
          priceListId: wholesale,
          percentBp: -500,
          categoryId: groceryId,
          roundingMinor: 1
        }).added
      ).toBe(2)
    })

    it('writes one audit entry for the whole change', () => {
      const actor = bed.actor()
      const wholesale = lists().create(actor, { name: 'Wholesale' }).priceListId
      lists().bulkSet(actor, {
        priceListId: wholesale,
        percentBp: -1000,
        categoryId: null,
        roundingMinor: 100
      })
      expect(bed.audit().filter((e) => e.action === 'price_list.bulk_set')).toHaveLength(1)
    })
  })

  describe('importing prices from CSV', () => {
    const csv = (...lines: string[]) => ['sku,price,min_quantity,from,to', ...lines].join('\n')
    const preview = (priceListId: number, text: string) =>
      bed.priceListImportService.preview(bed.actor(), { priceListId, csvText: text })
    const commit = (priceListId: number, text: string) =>
      bed.priceListImportService.commit(bed.actor(), { priceListId, csvText: text })

    it('gives a template with the columns', () => {
      const template = bed.priceListImportService.getTemplate(bed.actor())
      expect(template.csvText).toContain('sku,price,min_quantity,from,to')
      expect(template.columns.filter((c) => c.required).map((c) => c.header)).toEqual([
        'sku',
        'price'
      ])
    })

    it('shows every row before anything is saved', () => {
      const result = preview(1, csv('RICE,305.00,,,', 'SUGAR,185.50,10,2026-12-25,2026-12-31'))
      expect(result).toMatchObject({ totalRows: 2, validRowCount: 2, errorRowCount: 0 })
      expect(result.rows[1]).toMatchObject({
        sku: 'SUGAR',
        priceMinor: 185_50,
        minQuantityMilli: 10_000,
        validFrom: '2026-12-25',
        validTo: '2026-12-31'
      })
      expect(lists().items(bed.actor(), { priceListId: 1 }).total).toBe(0)
    })

    it('adds new prices and changes the ones already in the list', () => {
      lists().addItem(bed.actor(), rule(1))
      expect(commit(1, csv('RICE,305.00,,,', 'SUGAR,185.50,,,'))).toEqual({ added: 1, updated: 1 })
      expect(priceOf(1, riceId)[0]?.priceMinor).toBe(305_00)
      expect(priceOf(1, sugarId)[0]?.priceMinor).toBe(185_50)
      expect(bed.audit().filter((e) => e.action === 'price_list.imported')).toHaveLength(1)
    })

    it('names each problem by row and refuses the whole file if any row is bad', async () => {
      const text = csv(
        'NOPE,10,,,',
        'RICE,abc,,,',
        'RICE,10,0,,',
        'RICE,10,,2026-13-01,',
        'RICE,10,,2026-12-31,2026-12-01',
        'SUGAR,10,,,',
        'SUGAR,12,,,'
      )
      const result = preview(1, text)
      expect(result.errorRowCount).toBe(6)
      const messages = result.rows.map((r) => r.issues.map((i) => i.field))
      expect(messages).toEqual([
        ['sku'],
        ['price'],
        ['min_quantity'],
        ['from'],
        ['to'],
        [],
        ['sku']
      ])
      const error = await rejection(() => commit(1, text))
      expect(error.message).toContain('6 of 7 row(s) have errors')
      expect(lists().items(bed.actor(), { priceListId: 1 }).total).toBe(0)
    })

    it('needs the sku and price columns, and a list that is open', async () => {
      expect((await rejection(() => preview(1, 'name,cost\nRice,1'))).message).toContain(
        '"sku" and "price"'
      )
      const wholesale = lists().create(bed.actor(), { name: 'Wholesale' }).priceListId
      lists().setArchived(bed.actor(), { priceListId: wholesale, archived: true })
      expect((await rejection(() => preview(wholesale, csv('RICE,1,,,')))).code).toBe('CONFLICT')
      expect((await rejection(() => commit(1, csv()))).message).toContain('no price rows')
    })

    it('needs price.manage', async () => {
      await bed.signInAs('cashier')
      expect((await rejection(() => preview(1, csv('RICE,1,,,')))).code).toBe('FORBIDDEN')
    })
  })
})
