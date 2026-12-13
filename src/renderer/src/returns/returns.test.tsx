import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import type {
  ReturnableSale,
  ReturnDetail,
  ReturnInput,
  SaleDetail,
  SaleListItem
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const INVOICE: ReturnableSale = {
  saleId: 101,
  invoiceNumber: 'INV000001',
  completedAt: Date.UTC(2026, 9, 19, 6, 0),
  customerId: null,
  customerName: 'Meena Sundar',
  pricesIncludeTax: true,
  isVoided: false,
  window: { windowDays: 7, daysSinceSale: 1, expired: false, canOverride: true },
  onAccountOwedMinor: 0,
  lines: [
    {
      saleItemId: 1,
      lineNumber: 1,
      variantId: 10,
      description: 'Ponni Rice 5 kg',
      sku: 'RICE-5KG',
      unitCode: 'pcs',
      allowsFraction: false,
      returnable: true,
      soldMilli: 2000,
      returnedMilli: 0,
      returnableMilli: 2000,
      unitPriceMinor: 32_000,
      netMinor: 64_000,
      taxes: []
    },
    {
      saleItemId: 2,
      lineNumber: 2,
      variantId: 11,
      description: 'Loose Sugar',
      sku: 'SUGAR',
      unitCode: 'kg',
      allowsFraction: true,
      returnable: true,
      soldMilli: 2500,
      returnedMilli: 500,
      returnableMilli: 2000,
      unitPriceMinor: 4400,
      netMinor: 11_000,
      taxes: []
    }
  ],
  payments: [{ paymentMethodId: 1, methodName: 'Cash', kind: 'cash', amountMinor: 75_000 }],
  returns: []
}

function detailOf(input: ReturnInput): ReturnDetail {
  const refunded = input.refunds.reduce((sum, r) => sum + r.amountMinor, 0)
  return {
    saleReturnId: 7,
    returnNumber: 'CN000001',
    saleId: input.saleId,
    invoiceNumber: 'INV000001',
    returnedAt: Date.UTC(2026, 9, 20, 6, 0),
    processedByName: 'Ravi Kumar',
    reason: input.reason,
    customerName: 'Meena Sundar',
    pricesIncludeTax: true,
    lines: input.lines.map((line, index) => ({
      saleReturnItemId: index + 1,
      saleItemId: line.saleItemId,
      lineNumber: 1,
      description: 'Ponni Rice 5 kg',
      sku: 'RICE-5KG',
      unitCode: 'pcs',
      disposition: line.disposition,
      quantityMilli: line.quantityMilli,
      unitPriceMinor: 32_000,
      creditMinor: 32_000,
      taxMinor: 0,
      returnReasonCode: line.returnReasonCode ?? null,
      returnReasonName: null
    })),
    creditMinor: refunded,
    taxMinor: 0,
    taxSummary: [],
    refundDueMinor: refunded,
    refundedMinor: refunded,
    refunds: input.refunds.map((r, index) => ({
      returnRefundId: index + 1,
      saleReturnId: 7,
      returnNumber: 'CN000001',
      saleId: input.saleId,
      returnedAt: Date.UTC(2026, 9, 20, 6, 0),
      paymentMethodId: r.paymentMethodId,
      methodCode: 'cash',
      methodName: 'Cash',
      kind: 'cash',
      amountMinor: r.amountMinor,
      reference: r.reference ?? null
    }))
  }
}

const SALE_ITEM: SaleListItem = {
  saleId: 101,
  invoiceNumber: 'INV000001',
  completedAt: Date.UTC(2026, 9, 19, 6, 0),
  cashierName: 'Ravi Kumar',
  customerName: 'Meena Sundar',
  priceListName: null,
  lineCount: 2,
  grandTotalMinor: 75_000,
  paymentSummary: 'Cash',
  isVoided: false
}

function serveInvoice(invoice: ReturnableSale = INVOICE): void {
  fakeBackend.on('returns:find-sale', ({ invoiceNumber }) =>
    invoiceNumber.toUpperCase() === invoice.invoiceNumber ? invoice : null
  )
  fakeBackend.on('returns:list', () => ({ items: [], total: 0 }))
}

/** M16-14: every line being returned needs a reason; choose “Damaged” for all of them. */
async function giveReasons(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  for (const select of within(dialog).queryAllByRole('combobox', {
    name: /^Why .* is coming back$/
  })) {
    await user.selectOptions(select, 'damaged')
  }
}

async function openNewReturn(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: 'Returns' }))
  const list = await screen.findByRole('dialog', { name: 'Returns' })
  await user.click(within(list).getByRole('button', { name: 'Take a return' }))
  return screen.findByRole('dialog', { name: 'Take a return' })
}

async function findInvoice(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  invoiceNumber = 'INV000001'
) {
  await user.type(within(dialog).getByLabelText('Invoice number'), invoiceNumber)
  await user.click(within(dialog).getByRole('button', { name: 'Find invoice' }))
}

describe('Returns (M16)', () => {
  it('takes a return: shows what is due as quantities are entered, then records it', async () => {
    const user = userEvent.setup()
    serveInvoice()
    fakeBackend.on('returns:create', (input) => detailOf(input))
    fakeBackend.on('returns:get', () =>
      detailOf({
        saleId: 101,
        reason: 'Torn bag',
        lines: [{ saleItemId: 1, quantityMilli: 1000, disposition: 'restock' }],
        refunds: [{ paymentMethodId: 1, amountMinor: 32_000 }]
      })
    )
    renderApp('/sales')

    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    expect(await within(dialog).findByText('Ponni Rice 5 kg')).toBeTruthy()
    expect(within(dialog).getAllByText(/2 can come back/)).toHaveLength(2)
    // Sugar was part-returned before.
    expect(within(dialog).getByText(/already returned 0.5/)).toBeTruthy()

    // Nothing is due until something is coming back.
    expect(
      within(dialog).getByText('Enter the quantity coming back to see what is due.')
    ).toBeTruthy()

    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    // 1 of 2 bags from a line that cost ₹640.00 in all.
    expect(await within(dialog).findByText('The refund adds up.')).toBeTruthy()
    expect(within(dialog).getAllByText('₹320.00').length).toBeGreaterThan(0)
    expect(within(dialog).getByLabelText('Refund amount 1')).toHaveProperty('value', '320.00')

    await user.type(within(dialog).getByLabelText(/Reason/), 'Torn bag')
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:create')).toEqual([
        {
          saleId: 101,
          reason: 'Torn bag',
          lines: [
            {
              saleItemId: 1,
              quantityMilli: 1000,
              disposition: 'restock',
              returnReasonCode: 'damaged'
            }
          ],
          refunds: [{ paymentMethodId: 1, amountMinor: 32_000, reference: null }]
        }
      ])
    )
    const done = await screen.findByRole('dialog', { name: 'Return CN000001' })
    expect(within(done).getByText('Return recorded')).toBeTruthy()
  })

  it('on a credit sale, puts the refund back on the account first (M17-12)', async () => {
    const user = userEvent.setup()
    // ₹200.00 of this invoice is still owed on the customer's account.
    serveInvoice({ ...INVOICE, onAccountOwedMinor: 20_000 })
    fakeBackend.on('returns:create', (input) => detailOf(input))
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    await within(dialog).findByText('Ponni Rice 5 kg')

    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    expect(await within(dialog).findByRole('note')).toHaveProperty(
      'textContent',
      '₹200.00 goes back on Meena Sundar’s account, which still owes it on this invoice. The rest is paid back below.'
    )
    expect(within(dialog).getByLabelText('Refund amount 1')).toHaveProperty('value', '120.00')
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:create')).toEqual([
        expect.objectContaining({
          refunds: [
            { paymentMethodId: 9, amountMinor: 20_000 },
            { paymentMethodId: 1, amountMinor: 12_000, reference: null }
          ]
        })
      ])
    )
  })

  it('refunds to store credit on the customer’s account, instead of paying it out (M16-10)', async () => {
    const user = userEvent.setup()
    serveInvoice()
    fakeBackend.on('returns:create', (input) => detailOf(input))
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    await within(dialog).findByText('Ponni Rice 5 kg')

    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    const method = await within(dialog).findByLabelText('Refund method 1')
    expect(
      within(method)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toContain('Store credit (on account)')

    // ₹100.00 as store credit, the rest in cash.
    await user.click(within(dialog).getByRole('button', { name: 'Refund part another way' }))
    await user.selectOptions(
      within(dialog).getByLabelText('Refund method 2'),
      'Store credit (on account)'
    )
    const first = within(dialog).getByLabelText('Refund amount 1')
    await user.clear(first)
    await user.type(first, '220')
    const second = within(dialog).getByLabelText('Refund amount 2')
    await user.clear(second)
    await user.type(second, '100')
    expect(await within(dialog).findByText('The refund adds up.')).toBeTruthy()
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:create')).toEqual([
        expect.objectContaining({
          refunds: [
            { paymentMethodId: 9, amountMinor: 10_000 },
            { paymentMethodId: 1, amountMinor: 22_000, reference: null }
          ]
        })
      ])
    )
  })

  it('offers no store credit when the invoice has no customer (M16-10)', async () => {
    const user = userEvent.setup()
    serveInvoice({ ...INVOICE, customerName: null })
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    await within(dialog).findByText('Ponni Rice 5 kg')
    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    const method = await within(dialog).findByLabelText('Refund method 1')
    expect(
      within(method)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).not.toContain('Store credit (on account)')
  })

  it('splits a line so some goods go back on the shelf and some are written off', async () => {
    const user = userEvent.setup()
    serveInvoice()
    fakeBackend.on('returns:create', (input) => detailOf(input))
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    await within(dialog).findByText('Ponni Rice 5 kg')

    await user.click(
      within(dialog).getByRole('button', { name: 'Split Ponni Rice 5 kg into another row' })
    )
    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    await user.type(
      within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return (another row)'),
      '1'
    )
    expect(
      within(dialog).getByLabelText('What happens to Ponni Rice 5 kg (another row)')
    ).toHaveProperty('value', 'write_off')
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:create')).toEqual([
        expect.objectContaining({
          lines: [
            {
              saleItemId: 1,
              quantityMilli: 1000,
              disposition: 'restock',
              returnReasonCode: 'damaged'
            },
            {
              saleItemId: 1,
              quantityMilli: 1000,
              disposition: 'write_off',
              returnReasonCode: 'damaged'
            }
          ],
          refunds: [{ paymentMethodId: 1, amountMinor: 64_000, reference: null }]
        })
      ])
    )
  })

  it('refuses more than can come back, a refund that does not add up, and an unknown invoice', async () => {
    const user = userEvent.setup()
    serveInvoice()
    renderApp('/sales')
    const dialog = await openNewReturn(user)

    await user.type(within(dialog).getByLabelText('Invoice number'), 'INV999999')
    await user.click(within(dialog).getByRole('button', { name: 'Find invoice' }))
    expect(await within(dialog).findByText('No invoice INV999999 was found.')).toBeTruthy()

    await user.clear(within(dialog).getByLabelText('Invoice number'))
    await user.type(within(dialog).getByLabelText('Invoice number'), 'inv000001')
    await user.click(within(dialog).getByRole('button', { name: 'Find invoice' }))
    await within(dialog).findByText('Ponni Rice 5 kg')

    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '3')
    expect(
      await within(dialog).findByText('More than was sold, or already returned, on this invoice')
    ).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Record return and refund' })).toHaveProperty(
      'disabled',
      true
    )

    // Whole numbers only for a piece item; fractions are fine for kilograms.
    await user.clear(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'))
    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    await user.type(within(dialog).getByLabelText('Quantity of Loose Sugar to return'), '0.5')
    expect(await within(dialog).findByText('The refund adds up.')).toBeTruthy()

    // Refund less than is due.
    await user.clear(within(dialog).getByLabelText('Refund amount 1'))
    await user.type(within(dialog).getByLabelText('Refund amount 1'), '100')
    expect(await within(dialog).findByText(/still to refund/)).toBeTruthy()
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
    expect(await within(dialog).findAllByText(/is still to be refunded/)).not.toHaveLength(0)
    expect(fakeBackend.callsTo('returns:create')).toHaveLength(0)
  })

  it('splits a refund across methods', async () => {
    const user = userEvent.setup()
    serveInvoice()
    fakeBackend.on('returns:create', (input) => detailOf(input))
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    await within(dialog).findByText('Ponni Rice 5 kg')
    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    await within(dialog).findByText('The refund adds up.')

    await user.clear(within(dialog).getByLabelText('Refund amount 1'))
    await user.type(within(dialog).getByLabelText('Refund amount 1'), '200')
    await user.click(within(dialog).getByRole('button', { name: 'Refund part another way' }))
    await user.selectOptions(within(dialog).getByLabelText('Refund method 2'), '2')
    expect(within(dialog).getByLabelText('Refund amount 2')).toHaveProperty('value', '120.00')
    await user.type(within(dialog).getByLabelText('UPI reference (optional)'), 'UTR-5521')
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:create')).toEqual([
        expect.objectContaining({
          refunds: [
            { paymentMethodId: 1, amountMinor: 20_000, reference: null },
            { paymentMethodId: 2, amountMinor: 12_000, reference: 'UTR-5521' }
          ]
        })
      ])
    )
  })

  it('asks a manager to approve when a cashier takes a return', async () => {
    const user = userEvent.setup()
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    serveInvoice()
    fakeBackend.on('returns:create', (input) => {
      if (!input.overrideId) {
        throw new AppError('FORBIDDEN', 'Manager approval required', {
          permission: 'return.create',
          overridable: true
        })
      }
      return detailOf(input)
    })
    fakeBackend.on('returns:get', () =>
      detailOf({
        saleId: 101,
        reason: null,
        lines: [{ saleItemId: 1, quantityMilli: 1000, disposition: 'restock' }],
        refunds: [{ paymentMethodId: 1, amountMinor: 32_000 }]
      })
    )
    fakeBackend.on('auth:approve-override', () => ({
      overrideId: 'ovr-return-1',
      approvedBy: 'Ravi Kumar',
      expiresAt: Date.UTC(2026, 9, 20, 12, 15)
    }))
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    await within(dialog).findByText('Ponni Rice 5 kg')
    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    await within(dialog).findByText('The refund adds up.')
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))

    const approval = await screen.findByRole('dialog', { name: 'Manager approval needed' })
    await user.type(within(approval).getByLabelText("Approver's username"), 'owner')
    await user.type(within(approval).getByLabelText("Approver's password"), 'counter-top-42')
    await user.click(within(approval).getByRole('button', { name: 'Approve' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:create').at(-1)).toEqual(
        expect.objectContaining({ overrideId: 'ovr-return-1' })
      )
    )
    expect(await screen.findByRole('dialog', { name: 'Return CN000001' })).toBeTruthy()
  })

  it('cannot return a voided invoice, or one that is all back already', async () => {
    const user = userEvent.setup()
    serveInvoice({ ...INVOICE, isVoided: true })
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    expect(await within(dialog).findByText('This invoice was voided')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Record return and refund' })).toBeNull()
  })

  it('prints the receipt as the original once, then only as a duplicate', async () => {
    const user = userEvent.setup()
    serveInvoice()
    fakeBackend.on('returns:create', (input) => detailOf(input))
    fakeBackend.on('returns:get', () =>
      detailOf({
        saleId: 101,
        reason: null,
        lines: [{ saleItemId: 1, quantityMilli: 1000, disposition: 'restock' }],
        refunds: [{ paymentMethodId: 1, amountMinor: 32_000 }]
      })
    )
    fakeBackend.on('returns:print-receipt', () => ({
      printed: true,
      printerName: null,
      printMode: 'driver',
      paperWidthMm: 80,
      escPosByteLength: null
    }))
    fakeBackend.on('returns:preview-receipt', ({ isReprint }) => ({
      saleReturnId: 7,
      returnNumber: 'CN000001',
      paperWidthMm: 80,
      columns: 48,
      isReprint: Boolean(isReprint),
      lines: ['*** RETURN / CREDIT NOTE ***', 'TOTAL REFUND  ₹320.00'],
      html: '<html></html>'
    }))
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    await within(dialog).findByText('Ponni Rice 5 kg')
    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    await within(dialog).findByText('The refund adds up.')
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))

    const done = await screen.findByRole('dialog', { name: 'Return CN000001' })
    await user.click(within(done).getByRole('button', { name: 'Print receipt' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:print-receipt')).toEqual([
        { saleReturnId: 7, isReprint: false }
      ])
    )
    expect(await within(done).findByLabelText('Return receipt preview')).toBeTruthy()

    // From now on it is a duplicate.
    await user.click(await within(done).findByRole('button', { name: 'Reprint receipt' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:print-receipt').at(-1)).toEqual({
        saleReturnId: 7,
        isReprint: true
      })
    )
  })

  it('keeps the return when the receipt fails to print', async () => {
    const user = userEvent.setup()
    serveInvoice()
    fakeBackend.on('returns:create', (input) => detailOf(input))
    fakeBackend.on('returns:get', () =>
      detailOf({
        saleId: 101,
        reason: null,
        lines: [{ saleItemId: 1, quantityMilli: 1000, disposition: 'restock' }],
        refunds: [{ paymentMethodId: 1, amountMinor: 32_000 }]
      })
    )
    fakeBackend.on('returns:print-receipt', () => {
      throw new AppError('INTERNAL', 'The printer is offline')
    })
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    await within(dialog).findByText('Ponni Rice 5 kg')
    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    await within(dialog).findByText('The refund adds up.')
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
    const done = await screen.findByRole('dialog', { name: 'Return CN000001' })
    await user.click(within(done).getByRole('button', { name: 'Print receipt' }))
    expect(
      await within(done).findByText(/The return is saved, but the receipt did not print/)
    ).toBeTruthy()
    // It can be tried again.
    expect(within(done).getByRole('button', { name: 'Print receipt' })).toBeTruthy()
  })

  it('opens straight onto the invoice from its detail', async () => {
    const user = userEvent.setup()
    serveInvoice()
    fakeBackend.on('sales:list', () => ({ items: [SALE_ITEM], total: 1 }))
    const sale = {
      saleId: 101,
      invoiceNumber: 'INV000001',
      checkoutKey: 'chk',
      completedAt: SALE_ITEM.completedAt,
      cashierUserId: 1,
      cashierName: 'Ravi Kumar',
      customerId: null,
      customerName: null,
      priceListName: null,
      pricesIncludeTax: true,
      placeOfSupplyCode: null,
      grossMinor: 75_000,
      discountMinor: 0,
      taxableMinor: 75_000,
      taxMinor: 0,
      roundOffMinor: 0,
      grandTotalMinor: 75_000,
      paidMinor: 75_000,
      tenderedMinor: 75_000,
      changeMinor: 0,
      lines: [],
      taxSummary: [],
      payments: [],
      refunds: [],
      voidInfo: null
    } satisfies SaleDetail
    fakeBackend.on('sales:get', () => sale)
    renderApp('/sales')

    await user.click(await screen.findByRole('button', { name: 'View invoice INV000001' }))
    const detail = await screen.findByRole('dialog', { name: 'Invoice INV000001' })
    await user.click(within(detail).getByRole('button', { name: 'Return items' }))

    const dialog = await screen.findByRole('dialog', { name: 'Take a return' })
    expect(await within(dialog).findByText('Ponni Rice 5 kg')).toBeTruthy()
    expect(fakeBackend.callsTo('returns:find-sale')).toEqual([{ invoiceNumber: 'INV000001' }])
  })

  it('lists past returns', async () => {
    const user = userEvent.setup()
    fakeBackend.on('returns:list', () => ({
      total: 1,
      items: [
        {
          saleReturnId: 7,
          returnNumber: 'CN000001',
          saleId: 101,
          invoiceNumber: 'INV000001',
          returnedAt: Date.UTC(2026, 9, 20, 6, 0),
          processedByName: 'Ravi Kumar',
          customerName: 'Meena Sundar',
          itemCount: 1,
          refundDueMinor: 32_000
        }
      ]
    }))
    renderApp('/sales')
    await user.click(await screen.findByRole('button', { name: 'Returns' }))
    const list = await screen.findByRole('dialog', { name: 'Returns' })
    expect(await within(list).findByText('CN000001')).toBeTruthy()
    expect(within(list).getByText('Meena Sundar')).toBeTruthy()
    expect(within(list).getByText('₹320.00')).toBeTruthy()
  })

  it('has no axe violations on the return form', async () => {
    const user = userEvent.setup()
    serveInvoice()
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    await within(dialog).findByText('Ponni Rice 5 kg')
    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    await within(dialog).findByText('The refund adds up.')
    const results = await axe.run(document.body, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
      },
      rules: { 'color-contrast': { enabled: false } }
    })
    expect(
      results.violations.map(
        (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`
      )
    ).toEqual([])
  })
})

describe('Return policy settings (M16-08)', () => {
  it('saves the return window and whether a manager can approve late returns', async () => {
    const user = userEvent.setup()
    fakeBackend.on('returns:get-policy', () => ({
      windowDays: 7,
      managerCanOverride: true,
      noInvoiceLimitMinor: null
    }))
    fakeBackend.on('returns:set-policy', (input) => input)
    renderApp('/settings')

    const days = await screen.findByLabelText(/Return window/)
    expect((days as HTMLInputElement).value).toBe('7')
    await user.clear(days)
    await user.type(days, '4000')
    await user.click(screen.getByRole('button', { name: 'Save return settings' }))
    expect(await screen.findByText(/Enter a whole number of days from 1 to 3650/)).toBeTruthy()
    expect(fakeBackend.callsTo('returns:set-policy')).toHaveLength(0)

    await user.clear(days)
    await user.type(days, '14')
    await user.click(screen.getByRole('radio', { name: /Never accept/ }))
    await user.type(screen.getByLabelText(/Returns without an invoice/), '500')
    await user.click(screen.getByRole('button', { name: 'Save return settings' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:set-policy')).toEqual([
        { windowDays: 14, managerCanOverride: false, noInvoiceLimitMinor: 50000 }
      ])
    )
    expect(await screen.findByText('Return settings saved.')).toBeTruthy()
  })

  it('treats an empty window as no time limit', async () => {
    const user = userEvent.setup()
    fakeBackend.on('returns:get-policy', () => ({
      windowDays: 7,
      managerCanOverride: true,
      noInvoiceLimitMinor: null
    }))
    fakeBackend.on('returns:set-policy', (input) => input)
    renderApp('/settings')

    const days = await screen.findByLabelText(/Return window/)
    await user.clear(days)
    await user.click(screen.getByRole('button', { name: 'Save return settings' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:set-policy')).toEqual([
        { windowDays: null, managerCanOverride: true, noInvoiceLimitMinor: null }
      ])
    )
  })
})

describe('Return policy on the return screen (M16-09)', () => {
  const LATE: ReturnableSale = {
    ...INVOICE,
    window: { windowDays: 7, daysSinceSale: 12, expired: true, canOverride: true }
  }

  it('asks for a manager to accept a return after the window, and sends that with it', async () => {
    const user = userEvent.setup()
    serveInvoice(LATE)
    fakeBackend.on('returns:create', (input) => detailOf(input))
    fakeBackend.on('returns:get', () =>
      detailOf({
        saleId: 101,
        reason: null,
        lines: [{ saleItemId: 1, quantityMilli: 1000, disposition: 'restock' }],
        refunds: [{ paymentMethodId: 1, amountMinor: 32_000 }]
      })
    )
    renderApp('/sales')

    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    expect(await within(dialog).findByText('This invoice is past the return window')).toBeTruthy()
    expect(
      within(dialog).getByText(/sold 12 days ago and returns are taken for 7 days/)
    ).toBeTruthy()
    expect((await axe.run(dialog)).violations).toEqual([])

    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
    expect(
      await within(dialog).findByText(/Tick “Accept this return after the return window”/)
    ).toBeTruthy()
    expect(fakeBackend.callsTo('returns:create')).toHaveLength(0)

    await user.click(within(dialog).getByLabelText('Accept this return after the return window'))
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:create')).toEqual([
        expect.objectContaining({ saleId: 101, acceptLate: true })
      ])
    )
  })

  it('does not offer a late return at all when the store never accepts one', async () => {
    const user = userEvent.setup()
    serveInvoice({ ...LATE, window: { ...LATE.window, canOverride: false } })
    renderApp('/sales')

    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    expect(await within(dialog).findByText(/does not accept later ones/)).toBeTruthy()
    expect(within(dialog).queryByLabelText('Accept this return after the return window')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Record return and refund' })).toBeNull()
  })

  it('shows a product that cannot be returned and does not let it be entered', async () => {
    const user = userEvent.setup()
    serveInvoice({
      ...INVOICE,
      lines: INVOICE.lines.map((line) =>
        line.saleItemId === 1 ? { ...line, returnable: false } : line
      )
    })
    renderApp('/sales')

    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    expect(await within(dialog).findByText('Cannot be returned')).toBeTruthy()
    expect(
      (within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return') as HTMLInputElement)
        .disabled
    ).toBe(true)
    expect(
      (within(dialog).getByLabelText('Quantity of Loose Sugar to return') as HTMLInputElement)
        .disabled
    ).toBe(false)
    expect(within(dialog).queryByText('This invoice is past the return window')).toBeNull()
  })
})

describe('Returns without an invoice (M16-12)', () => {
  const RICE = {
    variantId: 10,
    productId: 1,
    name: 'Ponni Rice 5 kg',
    sku: 'RICE-5KG',
    unitCode: 'pcs',
    allowsFraction: false,
    sellingPriceMinor: 32_000,
    mrpMinor: null,
    taxClassId: 1,
    tracksInventory: true,
    onHandMilli: 5000
  }

  const MADE = {
    noInvoiceReturnId: 4,
    returnNumber: 'CN000004',
    returnedAt: Date.UTC(2026, 9, 20, 6, 0),
    processedByName: 'Ravi Kumar',
    reason: 'Lost the bill',
    customerId: null,
    customerName: null,
    lines: [
      {
        noInvoiceReturnItemId: 1,
        variantId: 10,
        description: 'Ponni Rice 5 kg',
        sku: 'RICE-5KG',
        unitCode: 'pcs',
        disposition: 'restock' as const,
        quantityMilli: 1000,
        catalogueUnitPriceMinor: 32_000,
        creditMinor: 30_000,
        priceEntered: true,
        returnReasonCode: null,
        returnReasonName: null
      }
    ],
    refundDueMinor: 30_000,
    refundedMinor: 30_000,
    refunds: [
      {
        paymentMethodId: 1,
        methodName: 'Cash',
        kind: 'cash' as const,
        amountMinor: 30_000,
        reference: null
      }
    ]
  }

  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Returns' }))
    const list = await screen.findByRole('dialog', { name: 'Returns' })
    await user.click(within(list).getByRole('button', { name: 'Return without an invoice' }))
    return screen.findByRole('dialog', { name: 'Return without an invoice' })
  }

  function serve(limitMinor: number | null): void {
    fakeBackend.on('returns:list', () => ({ items: [], total: 0 }))
    fakeBackend.on('returns:list-no-invoice', () => ({ items: [], total: 0 }))
    fakeBackend.on('returns:get-policy', () => ({
      windowDays: 7,
      managerCanOverride: true,
      noInvoiceLimitMinor: limitMinor
    }))
    fakeBackend.on('customers:list', () => ({ items: [], total: 0 }))
    fakeBackend.on('products:search', () => [RICE])
  }

  it('says so when the store has not switched them on', async () => {
    const user = userEvent.setup()
    serve(null)
    renderApp('/sales')
    const dialog = await openDialog(user)
    expect(
      await within(dialog).findByText('Returns without an invoice are switched off')
    ).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Record return and refund' })).toBeNull()
  })

  it('credits the catalogue price unless another amount is entered, and records it', async () => {
    const user = userEvent.setup()
    serve(100_000)
    fakeBackend.on('returns:create-no-invoice', () => MADE)
    fakeBackend.on('returns:get-no-invoice', () => MADE)
    renderApp('/sales')
    const dialog = await openDialog(user)

    await user.type(await within(dialog).findByLabelText('Add an item coming back'), 'rice')
    await user.click(await within(dialog).findByRole('button', { name: /Ponni Rice 5 kg/ }))
    expect(within(dialog).getByLabelText('Amount credited for Ponni Rice 5 kg')).toHaveProperty(
      'value',
      '320.00'
    )
    expect(
      within(dialog).getByText(/Most that can be refunded on one return: ₹1,000.00/)
    ).toBeTruthy()

    // The reason is needed.
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
    expect(await within(dialog).findByText('Enter the reason')).toBeTruthy()
    expect(fakeBackend.callsTo('returns:create-no-invoice')).toHaveLength(0)

    const credit = within(dialog).getByLabelText('Amount credited for Ponni Rice 5 kg')
    await user.clear(credit)
    await user.type(credit, '300')
    expect(within(dialog).getByText('Catalogue price would be ₹320.00')).toBeTruthy()
    await user.type(within(dialog).getByLabelText(/Reason/), 'Lost the bill')
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:create-no-invoice')).toEqual([
        {
          customerId: null,
          reason: 'Lost the bill',
          lines: [
            {
              variantId: 10,
              quantityMilli: 1000,
              disposition: 'restock',
              returnReasonCode: 'damaged',
              creditMinor: 30_000
            }
          ],
          refunds: [{ paymentMethodId: 1, amountMinor: 30_000 }]
        }
      ])
    )
    const done = await screen.findByRole('dialog', { name: 'Return CN000004' })
    expect(within(done).getByText('Return recorded')).toBeTruthy()
    expect(within(done).getByText('Amount entered')).toBeTruthy()
  })

  it('stops a return worth more than the limit before it is sent', async () => {
    const user = userEvent.setup()
    serve(10_000)
    renderApp('/sales')
    const dialog = await openDialog(user)

    await user.type(await within(dialog).findByLabelText('Add an item coming back'), 'rice')
    await user.click(await within(dialog).findByRole('button', { name: /Ponni Rice 5 kg/ }))
    await user.type(within(dialog).getByLabelText(/Reason/), 'Lost the bill')
    expect(await within(dialog).findByText(/Over the ₹100.00 limit/)).toBeTruthy()
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
    expect(fakeBackend.callsTo('returns:create-no-invoice')).toHaveLength(0)
  })

  it('lists returns without an invoice under the other returns', async () => {
    const user = userEvent.setup()
    serve(100_000)
    fakeBackend.on('returns:list-no-invoice', () => ({
      total: 1,
      items: [
        {
          noInvoiceReturnId: 4,
          returnNumber: 'CN000004',
          returnedAt: Date.UTC(2026, 9, 20, 6, 0),
          processedByName: 'Ravi Kumar',
          customerName: null,
          itemCount: 1,
          refundDueMinor: 30_000,
          reason: 'Lost the bill'
        }
      ]
    }))
    fakeBackend.on('returns:get-no-invoice', () => MADE)
    renderApp('/sales')
    await user.click(await screen.findByRole('button', { name: 'Returns' }))
    const list = await screen.findByRole('dialog', { name: 'Returns' })
    expect(await within(list).findByText('CN000004')).toBeTruthy()
    expect(within(list).getByText('Lost the bill')).toBeTruthy()
    await user.click(within(list).getByText('CN000004'))
    expect(await screen.findByRole('dialog', { name: 'Return CN000004' })).toBeTruthy()
  })
})

describe('Exchange in one step (M16-13)', () => {
  const DAL = {
    variantId: 20,
    productId: 2,
    name: 'Toor Dal 1 kg',
    sku: 'DAL',
    unitCode: 'pcs',
    allowsFraction: false,
    sellingPriceMinor: 15_000,
    mrpMinor: null,
    taxClassId: 1,
    tracksInventory: true,
    onHandMilli: 9000
  }

  async function openExchange(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: 'Returns' }))
    const list = await screen.findByRole('dialog', { name: 'Returns' })
    await user.click(within(list).getByRole('button', { name: 'Exchange goods' }))
    return screen.findByRole('dialog', { name: 'Exchange goods' })
  }

  async function chooseGoods(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
    await user.type(within(dialog).getByLabelText('Invoice number'), 'INV000001')
    await user.click(within(dialog).getByRole('button', { name: 'Find invoice' }))
    await within(dialog).findByRole('heading', { name: 'Goods coming back' })
    // 1 of 2 bags from a line that cost ₹640.00 in all.
    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg coming back'), '1')
    await user.click(within(dialog).getByRole('button', { name: 'Add an item' }))
    const search = await screen.findByRole('dialog', { name: 'Find product' })
    await user.type(within(search).getByLabelText('Search item'), 'dal')
    await user.click(
      await within(search).findByRole('button', { name: 'Add Toor Dal 1 kg to bill' })
    )
  }

  function serve(): void {
    fakeBackend.on('returns:list', () => ({ items: [], total: 0 }))
    fakeBackend.on('returns:list-no-invoice', () => ({ items: [], total: 0 }))
    fakeBackend.on('returns:find-sale', () => INVOICE)
    fakeBackend.on('products:search', () => [DAL])
  }

  const MADE = {
    exchangeId: 1,
    createdAt: Date.UTC(2026, 9, 20, 6, 0),
    returned: detailOf({
      saleId: 101,
      reason: null,
      lines: [{ saleItemId: 1, quantityMilli: 1000, disposition: 'restock' }],
      refunds: [{ paymentMethodId: 1, amountMinor: 32_000 }]
    }),
    sale: { saleId: 102, invoiceNumber: 'INV000002' } as SaleDetail,
    differenceMinor: -17_000
  }

  it('shows the difference and refunds it once, sending the return and the bill together', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('exchanges:create', () => MADE)
    renderApp('/sales')
    const dialog = await openExchange(user)
    await chooseGoods(user, dialog)

    // Goods ₹320.00 back, ₹150.00 new: ₹170.00 is refunded.
    expect(await within(dialog).findByText(/Refund to the customer/)).toBeTruthy()
    expect(within(dialog).getAllByText('₹170.00').length).toBeGreaterThan(0)
    await giveReasons(user, dialog)
    await user.click(within(dialog).getByRole('button', { name: 'Record exchange' }))

    await waitFor(() => expect(fakeBackend.callsTo('exchanges:create')).toHaveLength(1))
    expect(fakeBackend.callsTo('exchanges:create')[0]).toMatchObject({
      saleId: 101,
      returnLines: [{ saleItemId: 1, quantityMilli: 1000, disposition: 'restock' }],
      replacementLines: [{ variantId: 20, quantityMilli: 1000, unitPriceMinor: 15_000 }],
      settlement: [{ paymentMethodId: 1, amountMinor: 17_000 }]
    })
    const done = await screen.findByRole('dialog', { name: 'Exchange recorded' })
    expect(within(done).getByRole('button', { name: 'View return CN000001' })).toBeTruthy()
    expect(within(done).getByRole('button', { name: 'View invoice INV000002' })).toBeTruthy()
  })

  it('needs both the goods and a replacement before it can be recorded', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/sales')
    const dialog = await openExchange(user)
    await user.type(within(dialog).getByLabelText('Invoice number'), 'INV000001')
    await user.click(within(dialog).getByRole('button', { name: 'Find invoice' }))
    await within(dialog).findByRole('heading', { name: 'Goods coming back' })
    expect(
      (within(dialog).getByRole('button', { name: 'Record exchange' }) as HTMLButtonElement)
        .disabled
    ).toBe(true)
    expect(
      within(dialog).getByText('Choose the goods and the replacement to see the difference.')
    ).toBeTruthy()
  })

  it('shows the exchange on the return it made', async () => {
    const user = userEvent.setup()
    fakeBackend.on('returns:list', () => ({
      total: 1,
      items: [
        {
          saleReturnId: 7,
          returnNumber: 'CN000001',
          saleId: 101,
          invoiceNumber: 'INV000001',
          returnedAt: Date.UTC(2026, 9, 20, 6, 0),
          processedByName: 'Ravi Kumar',
          customerName: null,
          itemCount: 1,
          refundDueMinor: 32_000
        }
      ]
    }))
    fakeBackend.on('returns:list-no-invoice', () => ({ items: [], total: 0 }))
    fakeBackend.on('returns:get', () => MADE.returned)
    fakeBackend.on('exchanges:find', () => ({
      exchangeId: 1,
      saleReturnId: 7,
      returnNumber: 'CN000001',
      saleId: 102,
      invoiceNumber: 'INV000002'
    }))
    renderApp('/sales')
    await user.click(await screen.findByRole('button', { name: 'Returns' }))
    const list = await screen.findByRole('dialog', { name: 'Returns' })
    await user.click(await within(list).findByText('CN000001'))
    const detail = await screen.findByRole('dialog', { name: 'Return CN000001' })
    expect(await within(detail).findByText('INV000002')).toBeTruthy()
  })
})

describe('Return reasons (M16-14)', () => {
  it('asks why each returned item is coming back before it can be recorded', async () => {
    const user = userEvent.setup()
    serveInvoice()
    renderApp('/sales')
    const dialog = await openNewReturn(user)
    await findInvoice(user, dialog)
    await within(dialog).findByText('Ponni Rice 5 kg')
    await user.type(within(dialog).getByLabelText('Quantity of Ponni Rice 5 kg to return'), '1')
    await within(dialog).findByText('The refund adds up.')
    await user.click(within(dialog).getByRole('button', { name: 'Record return and refund' }))
    expect(await within(dialog).findByText('Choose why each item is coming back.')).toBeTruthy()
    expect(within(dialog).getByText('Choose why it is coming back')).toBeTruthy()
    expect(fakeBackend.callsTo('returns:create')).toHaveLength(0)
  })

  it('shows the reasons in Settings and adds, renames and archives them', async () => {
    const user = userEvent.setup()
    fakeBackend.on('returns:create-reason', ({ name }) => ({
      returnReasonCode: 'wrong_colour',
      name,
      sortOrder: 6,
      active: true,
      inUse: false
    }))
    fakeBackend.on('returns:update-reason', (input) => ({
      returnReasonCode: input.returnReasonCode,
      name: input.name,
      sortOrder: 1,
      active: true,
      inUse: false
    }))
    fakeBackend.on('returns:set-reason-active', (input) => ({
      returnReasonCode: input.returnReasonCode,
      name: 'Expired',
      sortOrder: 3,
      active: input.active,
      inUse: false
    }))
    renderApp('/settings')

    const list = await screen.findByRole('list', { name: 'Return reasons' })
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual(
      expect.arrayContaining([expect.stringContaining('Damaged'), expect.stringContaining('Other')])
    )
    // “Other” always stays on the list.
    expect(within(list).queryByRole('button', { name: 'Archive Other' })).toBeNull()

    await user.type(screen.getByLabelText('Add a reason'), 'Wrong colour')
    await user.click(screen.getByRole('button', { name: 'Add reason' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:create-reason')).toEqual([{ name: 'Wrong colour' }])
    )

    await user.click(within(list).getByRole('button', { name: 'Archive Expired' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:set-reason-active')).toEqual([
        { returnReasonCode: 'expired', active: false }
      ])
    )

    await user.click(within(list).getAllByRole('button', { name: 'Rename' })[0]!)
    const field = await screen.findByLabelText('New name for Damaged')
    await user.clear(field)
    await user.type(field, 'Damaged in transit')
    await user.click(screen.getByRole('button', { name: 'Save name' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('returns:update-reason')).toEqual([
        { returnReasonCode: 'damaged', name: 'Damaged in transit' }
      ])
    )
  })
})
