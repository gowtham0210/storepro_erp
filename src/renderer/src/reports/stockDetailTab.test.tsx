import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { StockDetailFilter, StockDetailReport, StockDetailRow } from '@shared/ipc/contract'
import { REPORT_METRICS } from '@shared/reports'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const makeRow = (variantId: number, over: Partial<StockDetailRow> = {}): StockDetailRow => ({
  variantId,
  name: 'Ponni Rice 1 kg',
  sku: 'RICE-1KG',
  unitCode: 'kg',
  categoryName: 'Staples',
  openingMilli: 10_000,
  inMilli: 5_000,
  outMilli: 2_000,
  closingMilli: 13_000,
  costPriceMinor: 5_000,
  closingValueMinor: 65_000,
  ...over
})

describe('Reports: stock detail', () => {
  it('shows figures with units, closing value, and a dash for null value', async () => {
    const inputs: StockDetailFilter[] = []
    const report: StockDetailReport = {
      from: '2026-10-19',
      to: '2026-10-19',
      items: [
        makeRow(1),
        makeRow(2, {
          name: 'Paper Bag',
          sku: 'BAG-S',
          unitCode: 'pcs',
          categoryName: null,
          openingMilli: 20_000,
          inMilli: 0,
          outMilli: 4_000,
          closingMilli: 16_000,
          costPriceMinor: null,
          closingValueMinor: null
        })
      ],
      totals: {
        itemCount: 2,
        closingValueMinor: 65_000,
        itemsWithoutCost: 1
      }
    }
    fakeBackend.on('reports:stock-detail', (input) => {
      inputs.push(input)
      return report
    })

    renderApp('/reports?tab=stockDetail&from=2026-10-19&to=2026-10-19')
    const table = await screen.findByRole('table', { name: 'Stock detail' })

    expect(inputs).toHaveLength(1)
    expect(screen.getByText('Items')).toBeTruthy()
    expect(screen.getByText('Closing stock value')).toBeTruthy()
    expect(screen.getByText('In stock without a cost price')).toBeTruthy()
    expect(screen.getAllByText('₹650.00').length).toBeGreaterThan(0)

    const riceRow = within(table).getByText('Ponni Rice 1 kg').closest('tr')!
    expect(
      within(riceRow)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(['Ponni Rice 1 kgRICE-1KG · Staples', '10 kg', '5 kg', '2 kg', '13 kg', '₹650.00'])

    const bagRow = within(table).getByText('Paper Bag').closest('tr')!
    expect(
      within(bagRow)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(['Paper BagBAG-S', '20 pcs', '0 pcs', '4 pcs', '16 pcs', '–'])

    expect(screen.getByText(REPORT_METRICS.stockIn.definition, { exact: false })).toBeTruthy()
    expect(screen.getByText(REPORT_METRICS.stockOut.definition, { exact: false })).toBeTruthy()
    expect(
      screen.getByText(/Choosing a past To date shows the stock at the end of that day\./)
    ).toBeTruthy()
  })

  it('sends filters and resets to offset 0 when filters or period change', async () => {
    const user = userEvent.setup()
    const inputs: StockDetailFilter[] = []
    fakeBackend.on('catalog:list-categories', () => [
      { categoryId: 7, name: 'Staples', active: true, productCount: 3 }
    ])
    fakeBackend.on('reports:stock-detail', (input) => {
      inputs.push(input)
      return {
        from: input.from,
        to: input.to,
        items: [makeRow(1)],
        totals: { itemCount: 150, closingValueMinor: 65_000, itemsWithoutCost: 0 }
      }
    })

    renderApp('/reports?tab=stockDetail&from=2026-10-19&to=2026-10-20')
    await screen.findByRole('table', { name: 'Stock detail' })
    expect(inputs[0]).toEqual({
      from: '2026-10-19',
      to: '2026-10-20',
      offset: 0,
      limit: 100
    })

    await user.type(screen.getByLabelText('Search'), 'rice')
    await waitFor(() =>
      expect(inputs).toContainEqual({
        from: '2026-10-19',
        to: '2026-10-20',
        search: 'rice',
        offset: 0,
        limit: 100
      })
    )

    await user.selectOptions(screen.getByLabelText('Category'), '7')
    await waitFor(() =>
      expect(inputs).toContainEqual({
        from: '2026-10-19',
        to: '2026-10-20',
        search: 'rice',
        categoryId: 7,
        offset: 0,
        limit: 100
      })
    )

    await user.click(screen.getByLabelText('Only items that moved'))
    await waitFor(() =>
      expect(inputs).toContainEqual({
        from: '2026-10-19',
        to: '2026-10-20',
        search: 'rice',
        categoryId: 7,
        movedOnly: true,
        offset: 0,
        limit: 100
      })
    )

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() =>
      expect(inputs.at(-1)).toEqual({
        from: '2026-10-19',
        to: '2026-10-20',
        search: 'rice',
        categoryId: 7,
        movedOnly: true,
        offset: 100,
        limit: 100
      })
    )

    const searchInput = screen.getByLabelText('Search')
    await user.clear(searchInput)
    await user.type(searchInput, 'ponni')
    await waitFor(() =>
      expect(inputs.at(-1)).toEqual({
        from: '2026-10-19',
        to: '2026-10-20',
        search: 'ponni',
        categoryId: 7,
        movedOnly: true,
        offset: 0,
        limit: 100
      })
    )

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() =>
      expect(inputs.at(-1)).toEqual({
        from: '2026-10-19',
        to: '2026-10-20',
        search: 'ponni',
        categoryId: 7,
        movedOnly: true,
        offset: 100,
        limit: 100
      })
    )

    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-21' } })
    await waitFor(() =>
      expect(inputs.at(-1)).toEqual({
        from: '2026-10-19',
        to: '2026-10-21',
        search: 'ponni',
        categoryId: 7,
        movedOnly: true,
        offset: 0,
        limit: 100
      })
    )
  })

  it('shows the empty message when no items match', async () => {
    const inputs: StockDetailFilter[] = []
    fakeBackend.on('reports:stock-detail', (input) => {
      inputs.push(input)
      return {
        from: input.from,
        to: input.to,
        items: [],
        totals: { itemCount: 0, closingValueMinor: 0, itemsWithoutCost: 0 }
      }
    })

    renderApp('/reports?tab=stockDetail&from=2026-10-19&to=2026-10-19')
    expect(await screen.findByText('No items match')).toBeTruthy()
    expect(inputs).toHaveLength(1)
  })

  it('sends no request and shows nothing for a backwards period', async () => {
    const inputs: StockDetailFilter[] = []
    fakeBackend.on('reports:stock-detail', (input) => {
      inputs.push(input)
      return {
        from: input.from,
        to: input.to,
        items: [],
        totals: { itemCount: 0, closingValueMinor: 0, itemsWithoutCost: 0 }
      }
    })

    renderApp('/reports?tab=stockDetail&from=2026-10-20&to=2026-10-19')
    expect(await screen.findByText('The end date is before the start date')).toBeTruthy()
    expect(inputs).toHaveLength(0)
    expect(fakeBackend.callsTo('reports:stock-detail')).toHaveLength(0)
    expect(screen.queryByRole('table', { name: 'Stock detail' })).toBeNull()
  })
})
