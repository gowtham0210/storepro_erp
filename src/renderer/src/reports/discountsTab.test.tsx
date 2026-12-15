import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { DiscountReport, DiscountRow } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const row = (key: string, label: string, over: Partial<DiscountRow> = {}): DiscountRow => ({
  key,
  label,
  billCount: 2,
  grossMinor: 100_000,
  discountMinor: 5_000,
  discountBp: 500,
  ...over
})

const REPORT: DiscountReport = {
  from: '2026-10-19',
  to: '2026-10-19',
  totals: row('total', 'Total', {
    billCount: 3,
    grossMinor: 150_000,
    discountMinor: 8_000,
    discountBp: 533
  }),
  byCustomer: [
    row('5', 'Meena Stores'),
    row('0', 'Walk-in', { discountMinor: 3_000, discountBp: 300 }),
    row('9', 'No Discount Co', { discountMinor: 0, discountBp: 0 })
  ],
  byItem: [row('1', 'Ponni Rice (RICE)')]
}

describe('Reports: discounts (M19-25)', () => {
  it('shows the discount by customer and by item, leaving out those with none', async () => {
    fakeBackend.on('reports:discounts', () => REPORT)
    renderApp('/reports?tab=discounts')
    const customers = await screen.findByRole('table', { name: 'Discount by customer' })
    expect(within(customers).getByText('Meena Stores')).toBeTruthy()
    expect(within(customers).getByText('Walk-in')).toBeTruthy()
    expect(within(customers).queryByText('No Discount Co')).toBeNull()
    expect(screen.getByRole('table', { name: 'Discount by item' })).toBeTruthy()
    expect(screen.getAllByText('5.3%').length).toBeGreaterThan(0)
  })
})
