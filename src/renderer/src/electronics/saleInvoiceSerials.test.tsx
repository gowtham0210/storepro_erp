import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { SaleDetail, SaleListItem } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const SALE: SaleDetail = {
  saleId: 101,
  invoiceNumber: 'INV000001',
  checkoutKey: 'chk-101',
  completedAt: Date.UTC(2026, 11, 7, 6, 0),
  cashierUserId: 1,
  cashierName: 'Ravi Kumar',
  customerId: null,
  customerName: null,
  priceListName: null,
  pricesIncludeTax: true,
  placeOfSupplyCode: null,
  grossMinor: 10_000_00,
  discountMinor: 0,
  taxableMinor: 8_474_58,
  taxMinor: 1_525_42,
  roundOffMinor: 0,
  grandTotalMinor: 10_000_00,
  paidMinor: 10_000_00,
  tenderedMinor: 10_000_00,
  changeMinor: 0,
  lines: [
    {
      saleItemId: 1,
      lineNumber: 1,
      variantId: 11,
      description: 'Phone X',
      sku: 'PHONE-X',
      hsnCode: null,
      unitCode: 'pcs',
      allowsFraction: false,
      quantityMilli: 1000,
      unitPriceMinor: 10_000_00,
      priceSource: null,
      priceListName: null,
      offerName: null,
      offerSavingMinor: 0,
      grossMinor: 10_000_00,
      discountMinor: 0,
      netMinor: 10_000_00,
      taxableMinor: 8_474_58,
      taxMinor: 1_525_42,
      totalMinor: 10_000_00,
      taxes: [],
      serials: [
        {
          serialPrimary: '490154203237518',
          serialSecondary: '490154203237526',
          warrantyMonths: 12,
          warrantyEndsOn: '2027-12-07'
        }
      ]
    }
  ],
  taxSummary: [],
  payments: [],
  refunds: [],
  voidInfo: null
}

const ITEM: SaleListItem = {
  saleId: SALE.saleId,
  invoiceNumber: SALE.invoiceNumber,
  completedAt: SALE.completedAt,
  cashierName: SALE.cashierName,
  customerName: null,
  priceListName: null,
  lineCount: 1,
  grandTotalMinor: SALE.grandTotalMinor,
  paymentSummary: 'Cash',
  isVoided: false
}

async function openInvoice(sale: SaleDetail): Promise<HTMLElement> {
  fakeBackend.on('sales:list', () => ({ items: [ITEM], total: 1 }))
  fakeBackend.on('sales:get', () => sale)
  renderApp('/sales')
  await userEvent.click(await screen.findByRole('button', { name: 'View invoice INV000001' }))
  return screen.findByRole('dialog', { name: /Invoice INV000001/i })
}

describe('serial numbers on the invoice screen (M25-08)', () => {
  it('shows the IMEI numbers and the warranty end date under the line', async () => {
    const dialog = await openInvoice(SALE)
    const box = within(dialog).getByTestId('sale-line-serials')
    expect(box.textContent).toContain('IMEI: 490154203237518 / 490154203237526')
    expect(box.textContent).toMatch(/Warranty: 12 months, till 7 Dec 2027/)
  })

  it('says when a device has no warranty', async () => {
    const line = SALE.lines[0]!
    const dialog = await openInvoice({
      ...SALE,
      lines: [
        {
          ...line,
          serials: [
            {
              serialPrimary: 'SN-9',
              serialSecondary: null,
              warrantyMonths: 0,
              warrantyEndsOn: null
            }
          ]
        }
      ]
    })
    const box = within(dialog).getByTestId('sale-line-serials')
    expect(box.textContent).toContain('S/N: SN-9')
    expect(box.textContent).toContain('No warranty')
  })

  it('shows nothing extra for a line without devices', async () => {
    const { serials: _unused, ...plain } = SALE.lines[0]!
    const dialog = await openInvoice({ ...SALE, lines: [plain] })
    expect(within(dialog).queryByTestId('sale-line-serials')).toBeNull()
  })
})
