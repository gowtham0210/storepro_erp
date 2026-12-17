import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { PartyItemRow, PartyItemsFilter, PartyItemsReport } from '@shared/ipc/contract'
import { REPORT_METRICS } from '@shared/reports'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const makeRow = (over: Partial<PartyItemRow> = {}): PartyItemRow => ({
  partyId: 5,
  partyName: 'Meena Stores',
  variantId: 1,
  itemName: 'Ponni Rice 1 kg',
  sku: 'RICE-1KG',
  unitCode: 'kg',
  quantityMilli: 12_500,
  amountMinor: 62_500,
  ...over
})

describe('Reports: items by party', () => {
  it('shows customer and supplier rows as cell text, including walk-in and negative rows', async () => {
    const user = userEvent.setup()
    const inputs: PartyItemsFilter[] = []
    const salesReport: PartyItemsReport = {
      side: 'sales',
      from: '2026-10-19',
      to: '2026-10-19',
      items: [
        makeRow(),
        makeRow({
          partyId: null,
          partyName: 'Walk-in',
          variantId: 2,
          itemName: 'Paper Bag',
          sku: 'BAG-S',
          unitCode: 'pcs',
          quantityMilli: 3_000,
          amountMinor: 1_500
        }),
        makeRow({
          partyId: 8,
          partyName: 'Raja Provision',
          variantId: 3,
          itemName: 'Toor Dal 1 kg',
          sku: 'DAL-1KG',
          unitCode: 'kg',
          quantityMilli: -2_000,
          amountMinor: -24_000
        })
      ],
      total: 3,
      totalAmountMinor: 40_000
    }
    const purchasesReport: PartyItemsReport = {
      side: 'purchases',
      from: '2026-10-19',
      to: '2026-10-19',
      items: [
        makeRow({
          partyId: 11,
          partyName: 'Sri Lakshmi Traders',
          variantId: 1,
          itemName: 'Ponni Rice 1 kg',
          sku: 'RICE-1KG',
          unitCode: 'kg',
          quantityMilli: 50_000,
          amountMinor: 200_000
        })
      ],
      total: 1,
      totalAmountMinor: 200_000
    }
    fakeBackend.on('reports:party-items', (input) => {
      inputs.push(input)
      return input.side === 'sales' ? salesReport : purchasesReport
    })

    renderApp('/reports?tab=partyItems&from=2026-10-19&to=2026-10-19')
    const customerTable = await screen.findByRole('table', { name: 'Items by customer' })

    expect(inputs).toHaveLength(1)
    expect(screen.getByText(REPORT_METRICS.partyItemsSold.label)).toBeTruthy()
    expect(screen.getByText(REPORT_METRICS.partyItemsSold.definition)).toBeTruthy()
    expect(screen.getByText('₹400.00')).toBeTruthy()

    const meenaRow = within(customerTable).getByText('Meena Stores').closest('tr')!
    expect(
      within(meenaRow)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(['Meena Stores', 'Ponni Rice 1 kgRICE-1KG', '12.5 kg', '₹625.00'])

    const walkInRow = within(customerTable).getByText('Walk-in').closest('tr')!
    expect(
      within(walkInRow)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(['Walk-in', 'Paper BagBAG-S', '3 pcs', '₹15.00'])

    const negativeRow = within(customerTable).getByText('Raja Provision').closest('tr')!
    const negativeCells = within(negativeRow).getAllByRole('cell')
    expect(negativeCells.map((c) => c.textContent)).toEqual([
      'Raja Provision',
      'Toor Dal 1 kgDAL-1KG',
      '-2 kg',
      '-₹240.00'
    ])
    expect(negativeCells[2]!.querySelector('.text-danger')?.textContent).toBe('-2 kg')
    expect(negativeCells[3]!.querySelector('.text-danger')?.textContent).toBe('-₹240.00')

    await user.selectOptions(screen.getByLabelText('Show'), 'purchases')
    const supplierTable = await screen.findByRole('table', { name: 'Items by supplier' })

    expect(screen.getByText(`${REPORT_METRICS.partyItemsBought.label} (before GST)`)).toBeTruthy()
    expect(
      within(supplierTable).getByRole('columnheader', { name: 'Amount (before GST)' })
    ).toBeTruthy()
    expect(screen.getByText(REPORT_METRICS.partyItemsBought.definition)).toBeTruthy()
    expect(screen.getAllByText('₹2,000.00').length).toBeGreaterThan(0)

    const supplierRow = within(supplierTable).getByText('Sri Lakshmi Traders').closest('tr')!
    expect(
      within(supplierRow)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(['Sri Lakshmi Traders', 'Ponni Rice 1 kgRICE-1KG', '50 kg', '₹2,000.00'])
  })

  it('drops "before GST" on the supplier side when the store has no GSTIN', async () => {
    const user = userEvent.setup()
    fakeBackend.on('store:get-profile', () => ({ ...STORE, taxRegistrationNumber: null }))
    fakeBackend.on('reports:party-items', (input) => ({
      side: input.side,
      from: input.from,
      to: input.to,
      items: [makeRow()],
      total: 1,
      totalAmountMinor: 62_500
    }))

    renderApp('/reports?tab=partyItems&from=2026-10-19&to=2026-10-19')
    await screen.findByRole('table', { name: 'Items by customer' })
    await user.selectOptions(screen.getByLabelText('Show'), 'purchases')
    const supplierTable = await screen.findByRole('table', { name: 'Items by supplier' })

    expect(screen.getByText(REPORT_METRICS.partyItemsBought.label)).toBeTruthy()
    expect(within(supplierTable).getByRole('columnheader', { name: 'Amount' })).toBeTruthy()
    expect(screen.queryByText(/before GST/)).toBeNull()
  })

  it('clears party search and keeps item search when Show changes', async () => {
    const user = userEvent.setup()
    const inputs: PartyItemsFilter[] = []
    fakeBackend.on('reports:party-items', (input) => {
      inputs.push(input)
      return {
        side: input.side,
        from: input.from,
        to: input.to,
        items: [makeRow()],
        total: 1,
        totalAmountMinor: 62_500
      }
    })

    renderApp('/reports?tab=partyItems&from=2026-10-19&to=2026-10-20')
    const customerTable = await screen.findByRole('table', { name: 'Items by customer' })
    expect(within(customerTable).getByRole('columnheader', { name: 'Customer' })).toBeTruthy()

    await user.type(screen.getByLabelText('Customer'), 'meena')
    await waitFor(() =>
      expect(inputs).toContainEqual({
        side: 'sales',
        from: '2026-10-19',
        to: '2026-10-20',
        partySearch: 'meena',
        offset: 0,
        limit: 100
      })
    )

    await user.type(screen.getByLabelText('Item'), 'rice')
    await waitFor(() =>
      expect(inputs).toContainEqual({
        side: 'sales',
        from: '2026-10-19',
        to: '2026-10-20',
        partySearch: 'meena',
        itemSearch: 'rice',
        offset: 0,
        limit: 100
      })
    )

    await user.selectOptions(screen.getByLabelText('Show'), 'purchases')
    const supplierTable = await screen.findByRole('table', { name: 'Items by supplier' })
    expect(within(supplierTable).getByRole('columnheader', { name: 'Supplier' })).toBeTruthy()
    expect((screen.getByLabelText('Supplier') as HTMLInputElement).value).toBe('')
    expect((screen.getByLabelText('Item') as HTMLInputElement).value).toBe('rice')

    await waitFor(() =>
      expect(inputs).toContainEqual({
        side: 'purchases',
        from: '2026-10-19',
        to: '2026-10-20',
        itemSearch: 'rice',
        offset: 0,
        limit: 100
      })
    )
    const purchaseRequests = inputs.filter((i) => i.side === 'purchases')
    expect(purchaseRequests.length).toBeGreaterThan(0)
    for (const req of purchaseRequests) {
      expect(req.partySearch).toBeUndefined()
    }
  })

  it('resets to offset 0 when searching after paging to page 2', async () => {
    const user = userEvent.setup()
    const inputs: PartyItemsFilter[] = []
    fakeBackend.on('reports:party-items', (input) => {
      inputs.push(input)
      return {
        side: input.side,
        from: input.from,
        to: input.to,
        items: [makeRow()],
        total: 150,
        totalAmountMinor: 62_500
      }
    })

    renderApp('/reports?tab=partyItems&from=2026-10-19&to=2026-10-20')
    await screen.findByRole('table', { name: 'Items by customer' })

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() =>
      expect(inputs.at(-1)).toEqual({
        side: 'sales',
        from: '2026-10-19',
        to: '2026-10-20',
        offset: 100,
        limit: 100
      })
    )

    await user.type(screen.getByLabelText('Item'), 'dal')
    await waitFor(() =>
      expect(inputs.at(-1)).toEqual({
        side: 'sales',
        from: '2026-10-19',
        to: '2026-10-20',
        itemSearch: 'dal',
        offset: 0,
        limit: 100
      })
    )
  })

  it('shows the empty message when no items match', async () => {
    const inputs: PartyItemsFilter[] = []
    fakeBackend.on('reports:party-items', (input) => {
      inputs.push(input)
      return {
        side: input.side,
        from: input.from,
        to: input.to,
        items: [],
        total: 0,
        totalAmountMinor: 0
      }
    })

    renderApp('/reports?tab=partyItems&from=2026-10-19&to=2026-10-19')
    expect(await screen.findByText('No items match')).toBeTruthy()
    expect(inputs).toHaveLength(1)
  })

  it('sends no request and shows nothing for a backwards period', async () => {
    const inputs: PartyItemsFilter[] = []
    fakeBackend.on('reports:party-items', (input) => {
      inputs.push(input)
      return {
        side: input.side,
        from: input.from,
        to: input.to,
        items: [],
        total: 0,
        totalAmountMinor: 0
      }
    })

    renderApp('/reports?tab=partyItems&from=2026-10-20&to=2026-10-19')
    expect(await screen.findByText('The end date is before the start date')).toBeTruthy()
    expect(inputs).toHaveLength(0)
    expect(fakeBackend.callsTo('reports:party-items')).toHaveLength(0)
    expect(screen.queryByRole('table', { name: 'Items by customer' })).toBeNull()
  })
})
