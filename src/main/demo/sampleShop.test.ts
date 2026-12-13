import { describe, expect, it } from 'vitest'
import { createTestbed } from '../auth/test/testbed'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { SteppedClock } from '../lib/clock'
import { TEST_STORE } from '@shared/test/stores'
import { OWNER } from '../auth/test/testbed'
import { createInvoker } from './invoker'
import { fillSampleShop } from './sampleActivity'
import { SAMPLE_ADMINISTRATOR } from './sampleShopService'

/** Fills the sample shop through the real handlers, with the shop's clock stepped back as in the app. */
function sampleBed(db: ReturnType<ReturnType<typeof useMigratedDb>>) {
  const bed = createTestbed(db)
  const stepped = new SteppedClock()
  bed.clock.now = () => stepped.now()
  const calls = { startRealShop: 0 }
  const ipc = createRealIpc(bed, {
    steppedClock: stepped,
    startRealShop: () => {
      calls.startRealShop++
    }
  })
  return { bed, ipc, calls }
}

describe('the sample shop', () => {
  const getDb = useMigratedDb()

  it('sets a store up and fills it with products, people, bills and phones', async () => {
    const { ipc } = sampleBed(getDb())
    const user = await ipc.invoke('sample:load')
    expect(user).toMatchObject({ username: 'demo', roleCode: 'administrator' })

    expect(await ipc.invoke('sample:get-status')).toEqual({
      isSample: true,
      username: SAMPLE_ADMINISTRATOR.username,
      password: SAMPLE_ADMINISTRATOR.password
    })
    expect(await ipc.invoke('store:get-profile')).toMatchObject({ name: 'Sample Provision Store' })

    const products = await ipc.invoke('products:list', { limit: 1 })
    expect(products.total).toBeGreaterThan(55)
    const customers = await ipc.invoke('customers:list', { status: 'all' })
    expect(customers.items.length).toBeGreaterThanOrEqual(7)
    const suppliers = await ipc.invoke('suppliers:list', {})
    expect(suppliers.items.length).toBe(3)
    const expenses = await ipc.invoke('expenses:list', {})
    expect(expenses.items.length).toBe(4)

    // Phones are tracked by IMEI, and one has a claim at the service centre.
    const phone = await ipc.invoke('serials:lookup', { query: '356938035643817' })
    expect(phone.devices.length).toBeGreaterThan(0)

    // About two weeks of bills, dated over the days, not all on one day.
    const sales = await ipc.invoke('sales:list', { limit: 200 })
    expect(sales.total).toBeGreaterThan(40)
    const days = new Set(sales.items.map((s) => new Date(s.completedAt).toDateString()))
    expect(days.size).toBeGreaterThanOrEqual(12)
    expect(Math.max(...sales.items.map((s) => s.completedAt))).toBeLessThanOrEqual(Date.now())

    // One bill to a business in another state carries IGST and that state.
    const interState = sales.items.filter((s) => s.customerName === 'Bengaluru Provisions')
    expect(interState).toHaveLength(1)
    const detail = await ipc.invoke('sales:get', { saleId: interState[0]!.saleId })
    expect(detail.placeOfSupplyCode).toBe('29')
    expect(detail.taxSummary.map((t) => t.code)).toEqual(['IGST'])
  }, 120_000)

  it('runs every step of the shop history without one failing', async () => {
    const { bed, ipc } = sampleBed(getDb())
    await ipc.invoke('setup:complete', { store: TEST_STORE, administrator: OWNER })
    const actor = bed.auth.authorize('signed-in', {})
    if (!actor) throw new Error('not signed in')
    const stepped = new SteppedClock()
    bed.clock.now = () => stepped.now()
    const { steps } = await fillSampleShop(createInvoker(ipc.handlers, actor), stepped)
    expect(steps).toEqual([])
  }, 120_000)

  it('does not need the sign-in to be typed: the demo owner is signed in afterwards', async () => {
    const { ipc } = sampleBed(getDb())
    await ipc.invoke('sample:load')
    expect(await ipc.invoke('auth:get-state')).toMatchObject({
      status: 'signed-in',
      user: { username: 'demo' }
    })
  }, 120_000)

  it('refuses to load over a store that is already set up', async () => {
    const { ipc } = sampleBed(getDb())
    await ipc.invoke('sample:load')
    expect(await ipc.send('sample:load')).toMatchObject({ ok: false, error: { code: 'CONFLICT' } })
  }, 120_000)

  it('starts a real shop only from a sample shop', async () => {
    const { ipc, calls } = sampleBed(getDb())
    await ipc.invoke('sample:load')
    await ipc.invoke('sample:start-real-shop')
    expect(calls.startRealShop).toBe(1)
  }, 120_000)

  it('will not delete a real shop', async () => {
    const bed = createTestbed(getDb())
    let wiped = 0
    const ipc = createRealIpc(bed, { startRealShop: () => void wiped++ })
    await ipc.invoke('setup:complete', {
      store: (await import('@shared/test/stores')).TEST_STORE,
      administrator: { username: 'owner', displayName: 'Ravi Kumar', password: 'counter-top-42' }
    })
    expect(await ipc.invoke('sample:get-status')).toMatchObject({ isSample: false, password: null })
    expect(await ipc.send('sample:start-real-shop')).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' }
    })
    expect(wiped).toBe(0)
  })
})
