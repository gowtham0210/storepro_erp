import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import type {
  GoodsReceiptDetail,
  ItemLookup,
  PrintJobResult,
  PurchaseOrderDetail,
  SupplierBill,
  SupplierOpeningBalance,
  SupplierPaymentDetail,
  SupplierStatement,
  SupplierStatementEntry,
  SupplierListItem
} from '@shared/ipc/contract'
import { fakeBackend, STORE, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'
import { chooseMore, openMore } from '../test/menu'

const SUPPLIER: SupplierListItem = {
  supplierId: 1,
  name: 'Anand Wholesale',
  contactPerson: 'Anand',
  phone: '98400 12345',
  email: null,
  address: 'Koyambedu, Chennai',
  taxRegistrationNumber: '33AAAAA0000A1Z9',
  paymentTermsDays: 15,
  active: true,
  documentCount: 2,
  balanceMinor: 18_500_00,
  overdueMinor: 5_000_00
}

const SOAP: ItemLookup = {
  variantId: 11,
  productId: 2,
  name: 'Neem Soap',
  sku: 'SOAP-100',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 4500,
  mrpMinor: 5000,
  taxClassId: 2,
  tracksInventory: true,
  onHandMilli: 3000
}

const ORDER: PurchaseOrderDetail = {
  purchaseOrderId: 5,
  orderNumber: 'PO000005',
  status: 'confirmed',
  supplierId: 1,
  supplierName: 'Anand Wholesale',
  notes: null,
  createdByName: 'Ravi Kumar',
  createdAt: Date.UTC(2026, 9, 18, 5, 0),
  updatedAt: Date.UTC(2026, 9, 18, 5, 0),
  confirmedAt: Date.UTC(2026, 9, 18, 5, 1),
  closedAt: null,
  cancelledAt: null,
  totalMinor: 76_800,
  lines: [
    {
      lineNumber: 1,
      variantId: SOAP.variantId,
      name: SOAP.name,
      sku: SOAP.sku,
      unitCode: 'pcs',
      allowsFraction: false,
      quantityMilli: 24_000,
      unitCostMinor: 3200,
      totalMinor: 76_800,
      receivedMilli: 10_000,
      outstandingMilli: 14_000
    }
  ],
  receipts: []
}

const PRINTED: PrintJobResult = {
  printed: true,
  printerName: null,
  printMode: 'driver',
  paperWidthMm: 80,
  escPosByteLength: null
}

function serveSuppliers(): void {
  fakeBackend.on('suppliers:list', () => ({ items: [SUPPLIER], total: 1 }))
}

describe('Suppliers screen (M15-01)', () => {
  it('lists suppliers and adds one, keeping empty details empty', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('suppliers:create', (input) => ({
      ...SUPPLIER,
      supplierId: 2,
      ...input,
      paymentTermsDays: input.paymentTermsDays ?? null,
      documentCount: 0,
      active: true
    }))
    renderApp('/suppliers')

    expect(await screen.findByText('Anand Wholesale')).toBeTruthy()
    expect(screen.getByText('33AAAAA0000A1Z9')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Add supplier' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add supplier' })

    // The name is required.
    await user.click(within(dialog).getByRole('button', { name: 'Add supplier' }))
    expect(await within(dialog).findAllByText('Enter the supplier name')).not.toHaveLength(0)
    expect(fakeBackend.callsTo('suppliers:create')).toHaveLength(0)

    await user.type(within(dialog).getByLabelText(/Supplier name/), 'Balaji Traders')
    await user.type(within(dialog).getByLabelText('Phone'), '044 2345 6789')
    await user.click(within(dialog).getByRole('button', { name: 'Add supplier' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:create')).toEqual([
        {
          name: 'Balaji Traders',
          contactPerson: null,
          phone: '044 2345 6789',
          email: null,
          address: null,
          taxRegistrationNumber: null,
          paymentTermsDays: null
        }
      ])
    )
    expect(await screen.findByText('Balaji Traders was added.')).toBeTruthy()
  })

  it('shows a server GSTIN error under the GSTIN box and keeps Add supplier open', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    const message = 'This GSTIN has a typing mistake: its last character does not match'
    fakeBackend.on('suppliers:create', () => {
      throw new AppError('VALIDATION_FAILED', message, [{ path: 'taxRegistrationNumber', message }])
    })
    renderApp('/suppliers')

    await user.click(await screen.findByRole('button', { name: 'Add supplier' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add supplier' })
    await user.type(within(dialog).getByLabelText(/Supplier name/), 'Bad GSTIN Co')
    const gstin = within(dialog).getByLabelText(/GSTIN or tax number/)
    await user.type(gstin, '33AAPFU0939F1Z3')
    await user.click(within(dialog).getByRole('button', { name: 'Add supplier' }))

    expect(await within(dialog).findByText(message)).toBeTruthy()
    expect(gstin.getAttribute('aria-invalid')).toBe('true')
    const errorId = gstin
      .getAttribute('aria-describedby')
      ?.split(' ')
      .find((id) => id.endsWith('-error'))
    expect(errorId ? document.getElementById(errorId)?.textContent : undefined).toBe(message)
    expect(screen.getByRole('dialog', { name: 'Add supplier' })).toBeTruthy()
  })

  it('shows payment terms and saves them with the supplier (M15-15)', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('suppliers:update', (input) => ({
      ...SUPPLIER,
      ...input,
      paymentTermsDays: input.paymentTermsDays ?? null
    }))
    renderApp('/suppliers')
    expect(await screen.findByText('15 days')).toBeTruthy()

    await chooseMore(user, 'Anand Wholesale', 'Edit')
    const dialog = await screen.findByRole('dialog', { name: 'Edit supplier' })
    const terms = within(dialog).getByLabelText(/Payment terms/)
    expect((terms as HTMLInputElement).value).toBe('15')

    await user.clear(terms)
    await user.type(terms, '2 weeks')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    expect(await within(dialog).findAllByText('Enter a whole number of days')).not.toHaveLength(0)

    await user.clear(terms)
    await user.type(terms, '30')
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:update')).toEqual([
        expect.objectContaining({ supplierId: 1, paymentTermsDays: 30 })
      ])
    )
  })

  it('asks before archiving, then archives', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('suppliers:set-active', ({ supplierId, active }) => ({
      ...SUPPLIER,
      supplierId,
      active
    }))
    renderApp('/suppliers')
    await screen.findByText('Anand Wholesale')

    await chooseMore(user, 'Anand Wholesale', 'Archive')
    const confirm = await screen.findByRole('dialog', { name: 'Archive Anand Wholesale?' })
    await user.click(within(confirm).getByRole('button', { name: 'Archive supplier' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:set-active')).toEqual([
        { supplierId: 1, active: false }
      ])
    )
  })

  it('is read-only for someone who can view but not manage suppliers', async () => {
    serveSuppliers()
    fakeBackend.authState = {
      status: 'signed-in',
      user: userWithRole('inventory_operator', {
        permissions: ['supplier.view']
      })
    }
    renderApp('/suppliers')
    await screen.findByText('Anand Wholesale')
    expect(screen.queryByRole('button', { name: 'Add supplier' })).toBeNull()
    expect(screen.queryByRole('button', { name: /More actions for Anand/ })).toBeNull()
  })
})

describe('Supplier opening balance (M15-09)', () => {
  const OPENING: SupplierOpeningBalance = {
    supplierLedgerEntryId: 7,
    supplierId: 1,
    amountMinor: 12_500_00,
    asOfDate: '2026-10-01',
    recordedAt: Date.UTC(2026, 9, 18, 5, 0),
    recordedByName: 'Ravi Kumar'
  }

  it('enters what is owed, or an advance as a negative amount', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('suppliers:get-opening-balance', () => null)
    fakeBackend.on('suppliers:set-opening-balance', (input) => ({ ...OPENING, ...input }))
    renderApp('/suppliers')

    await screen.findByText('Anand Wholesale')
    await chooseMore(user, 'Anand Wholesale', 'Opening balance')
    const dialog = await screen.findByRole('dialog', {
      name: 'Opening balance for Anand Wholesale'
    })
    await within(dialog).findByLabelText(/Amount/)

    // The amount is required.
    await user.click(within(dialog).getByRole('button', { name: 'Save opening balance' }))
    expect(await within(dialog).findAllByText('Enter an amount above zero')).not.toHaveLength(0)
    expect(fakeBackend.callsTo('suppliers:set-opening-balance')).toHaveLength(0)

    await user.type(within(dialog).getByLabelText(/Amount/), '750')
    await user.click(within(dialog).getByRole('radio', { name: /Anand Wholesale owes us/ }))
    const date = within(dialog).getByLabelText(/Owed as of/)
    await user.clear(date)
    await user.type(date, '2026-10-01')
    await user.click(within(dialog).getByRole('button', { name: 'Save opening balance' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:set-opening-balance')).toEqual([
        { supplierId: 1, amountMinor: -750_00, asOfDate: '2026-10-01' }
      ])
    )
    expect(
      await screen.findByText('The opening balance for Anand Wholesale was saved.')
    ).toBeTruthy()
  })

  it('shows the one already entered, and removes it only with a reason', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    let current: SupplierOpeningBalance | null = OPENING
    fakeBackend.on('suppliers:get-opening-balance', () => current)
    fakeBackend.on('suppliers:reverse-opening-balance', () => {
      current = null
    })
    renderApp('/suppliers')

    await screen.findByText('Anand Wholesale')
    await chooseMore(user, 'Anand Wholesale', 'Opening balance')
    const dialog = await screen.findByRole('dialog', {
      name: 'Opening balance for Anand Wholesale'
    })
    expect(await within(dialog).findByText(/We owed Anand Wholesale/)).toBeTruthy()
    expect(within(dialog).getByText('₹12,500.00')).toBeTruthy()
    expect(within(dialog).getByText('Entered by Ravi Kumar.')).toBeTruthy()
    expect((await axe.run(dialog)).violations).toEqual([])

    await user.click(within(dialog).getByRole('button', { name: 'Remove…' }))
    await user.click(within(dialog).getByRole('button', { name: 'Remove opening balance' }))
    expect(await within(dialog).findAllByText('Enter a reason')).not.toHaveLength(0)
    expect(fakeBackend.callsTo('suppliers:reverse-opening-balance')).toHaveLength(0)

    await user.type(within(dialog).getByLabelText(/Reason/), 'Typed the wrong amount')
    await user.click(within(dialog).getByRole('button', { name: 'Remove opening balance' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:reverse-opening-balance')).toEqual([
        { supplierId: 1, reason: 'Typed the wrong amount' }
      ])
    )
    // With it removed, the right amount can be entered straight away.
    expect(await screen.findByRole('button', { name: 'Save opening balance' })).toBeTruthy()
  })

  it('refreshes the statement after the opening balance changes', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    let current: SupplierOpeningBalance | null = OPENING
    fakeBackend.on('suppliers:get-opening-balance', () => current)
    fakeBackend.on('suppliers:reverse-opening-balance', () => {
      current = null
    })
    fakeBackend.on('suppliers:get-statement', () => ({
      supplierId: 1,
      supplierName: 'Anand Wholesale',
      from: null,
      to: '2026-10-19',
      broughtForwardMinor: 0,
      entries: [],
      totals: { billedMinor: 0, paidMinor: 0, creditedMinor: 0, otherMinor: current ? 1 : 0 },
      closingBalanceMinor: 0
    }))
    renderApp('/suppliers')

    const openStatement = async (): Promise<HTMLElement> => {
      await user.click(await screen.findByRole('button', { name: 'Statement for Anand Wholesale' }))
      const dialog = await screen.findByRole('dialog', { name: 'Statement for Anand Wholesale' })
      await within(dialog).findByText('Nothing in these dates')
      return dialog
    }
    await openStatement()
    await user.keyboard('{Escape}')
    const loads = fakeBackend.callsTo('suppliers:get-statement').length

    await chooseMore(user, 'Anand Wholesale', 'Opening balance')
    const dialog = await screen.findByRole('dialog', {
      name: 'Opening balance for Anand Wholesale'
    })
    await user.click(await within(dialog).findByRole('button', { name: 'Remove…' }))
    await user.type(within(dialog).getByLabelText(/Reason/), 'Typed the wrong amount')
    await user.click(within(dialog).getByRole('button', { name: 'Remove opening balance' }))
    // With it removed, the dialog changes to entering a new one.
    const entering = await screen.findByRole('dialog', {
      name: 'Opening balance for Anand Wholesale'
    })
    await within(entering).findByRole('button', { name: 'Save opening balance' })
    await user.click(within(entering).getByRole('button', { name: 'Cancel' }))

    await openStatement()
    expect(fakeBackend.callsTo('suppliers:get-statement').length).toBeGreaterThan(loads)
  })

  it('is not offered to someone who cannot pay suppliers', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('inventory_operator') }
    renderApp('/suppliers')
    expect(await openMore(user, 'Anand Wholesale')).not.toContain('Opening balance')
  })
})

describe('Supplier statement (M15-16)', () => {
  const entry = (
    overrides: Partial<SupplierStatementEntry> & Pick<SupplierStatementEntry, 'key' | 'kind'>
  ): SupplierStatementEntry => ({
    of:
      overrides.kind === 'reversal' ? 'payment' : (overrides.kind as SupplierStatementEntry['of']),
    occurredAt: Date.UTC(2026, 9, 10, 6, 30),
    date: '2026-10-10',
    documentNumber: null,
    goodsReceiptId: null,
    supplierPaymentId: null,
    method: null,
    reference: null,
    note: null,
    reversed: false,
    amountMinor: 0,
    balanceMinor: 0,
    ...overrides
  })

  const STATEMENT: SupplierStatement = {
    supplierId: 1,
    supplierName: 'Anand Wholesale',
    from: '2026-10-05',
    to: '2026-10-19',
    broughtForwardMinor: 1_000_00,
    entries: [
      entry({
        key: 'goods_receipts:1',
        kind: 'bill',
        date: '2026-10-05',
        documentNumber: 'GRN000001',
        goodsReceiptId: 1,
        reference: 'AW/2291',
        amountMinor: 5_000_00,
        balanceMinor: 6_000_00
      }),
      entry({
        key: 'supplier_payments:1',
        kind: 'payment',
        documentNumber: 'PV000001',
        supplierPaymentId: 1,
        method: 'cheque',
        reference: '004512',
        reversed: true,
        amountMinor: -7_000_00,
        balanceMinor: -1_000_00
      }),
      entry({
        key: 'supplier_ledger_entries:4',
        kind: 'reversal',
        documentNumber: 'PV000001',
        supplierPaymentId: 1,
        note: 'Cheque bounced',
        amountMinor: 7_000_00,
        balanceMinor: 6_000_00
      })
    ],
    totals: { billedMinor: 5_000_00, paidMinor: 0, creditedMinor: 0, otherMinor: 0 },
    closingBalanceMinor: 6_000_00
  }

  it('shows the entries with the balance after each, for the chosen dates', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('suppliers:get-statement', () => STATEMENT)
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('inventory_operator') }
    renderApp('/suppliers')

    await user.click(await screen.findByRole('button', { name: 'Statement for Anand Wholesale' }))
    const dialog = await screen.findByRole('dialog', { name: 'Statement for Anand Wholesale' })
    const table = await within(dialog).findByRole('table', {
      name: 'Statement for Anand Wholesale'
    })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((row) => row.textContent)).toEqual([
      '5 Oct 2026Bill GRN000001 Supplier bill AW/2291₹5,000.00₹6,000.00',
      '10 Oct 2026Payment PV000001 ReversedCheque 004512₹7,000.00₹1,000.00 advanceVoucher',
      '10 Oct 2026Payment PV000001 reversed Cheque bounced₹7,000.00₹6,000.00'
    ])
    const summary = within(dialog).getByRole('region', { name: 'Statement summary' })
    expect(within(summary).getByText('Balance before 5 Oct 2026').nextSibling?.textContent).toBe(
      '₹1,000.00'
    )
    expect(
      within(summary).getByText('Balance at the end of 19 Oct 2026').nextSibling?.textContent
    ).toBe('₹6,000.00')
    expect((await axe.run(dialog)).violations).toEqual([])

    // The first call is up to today, from the first entry.
    expect(fakeBackend.callsTo('suppliers:get-statement')[0]).toEqual({
      supplierId: 1,
      to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)
    })
    const from = within(dialog).getByLabelText(/From/)
    await user.type(from, '2026-10-05')
    const to = within(dialog).getByLabelText(/^To/)
    await user.clear(to)
    await user.type(to, '2026-10-19')
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:get-statement').at(-1)).toEqual({
        supplierId: 1,
        from: '2026-10-05',
        to: '2026-10-19'
      })
    )
  })

  it('reverses a payment from the statement, with a manager’s approval when needed', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    const unreversed = {
      ...STATEMENT,
      entries: STATEMENT.entries.slice(0, 2).map((e) => ({ ...e, reversed: false }))
    }
    fakeBackend.on('suppliers:get-statement', () => unreversed)
    fakeBackend.on('suppliers:reverse-payment', (input) => {
      if (!input.overrideId) {
        throw new AppError('FORBIDDEN', 'Manager approval required', {
          permission: 'supplier.pay',
          overridable: true
        })
      }
      return { payment: {} as SupplierPaymentDetail, balanceMinor: 6_000_00 }
    })
    fakeBackend.on('auth:approve-override', () => ({
      overrideId: 'ovr-pay-1',
      approvedBy: 'Ravi Kumar',
      expiresAt: Date.UTC(2026, 9, 20, 12, 15)
    }))
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('inventory_operator') }
    renderApp('/suppliers')

    await user.click(await screen.findByRole('button', { name: 'Statement for Anand Wholesale' }))
    const statement = await screen.findByRole('dialog', { name: 'Statement for Anand Wholesale' })
    await user.click(
      await within(statement).findByRole('button', { name: 'Reverse payment PV000001' })
    )
    const confirm = await screen.findByRole('dialog', { name: 'Reverse payment PV000001?' })
    await user.click(within(confirm).getByRole('button', { name: 'Reverse payment' }))
    expect(await within(confirm).findAllByText('Enter a reason')).not.toHaveLength(0)

    await user.type(within(confirm).getByLabelText(/Reason/), 'Cheque bounced')
    await user.click(within(confirm).getByRole('button', { name: 'Reverse payment' }))
    const approval = await screen.findByRole('dialog', { name: 'Manager approval needed' })
    await user.type(within(approval).getByLabelText("Approver's username"), 'owner')
    await user.type(within(approval).getByLabelText("Approver's password"), 'counter-top-42')
    await user.click(within(approval).getByRole('button', { name: 'Approve' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:reverse-payment').at(-1)).toEqual({
        supplierPaymentId: 1,
        reason: 'Cheque bounced',
        overrideId: 'ovr-pay-1'
      })
    )
    expect(await screen.findByText('Payment PV000001 was reversed.')).toBeTruthy()
    // Bills have no reverse action.
    expect(within(statement).getAllByRole('button', { name: /Reverse payment/ })).toHaveLength(1)
  })

  it('prints the statement for the chosen dates, and a payment voucher', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('suppliers:get-statement', () => STATEMENT)
    fakeBackend.on('suppliers:print-statement', () => PRINTED)
    let voucherFails = true
    fakeBackend.on('suppliers:print-payment-voucher', () => {
      if (voucherFails) throw new AppError('NOT_FOUND', 'Printer “Counter” is not available')
      return PRINTED
    })
    renderApp('/suppliers')

    await user.click(await screen.findByRole('button', { name: 'Statement for Anand Wholesale' }))
    const dialog = await screen.findByRole('dialog', { name: 'Statement for Anand Wholesale' })
    await within(dialog).findByRole('table', { name: 'Statement for Anand Wholesale' })
    await user.type(within(dialog).getByLabelText(/From/), '2026-10-05')
    await user.click(within(dialog).getByRole('button', { name: 'Print statement' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:print-statement')).toEqual([
        { supplierId: 1, from: '2026-10-05', to: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }
      ])
    )
    expect(await screen.findByText('Statement sent to the printer.')).toBeTruthy()

    // A failed print says so; nothing else changes.
    await user.click(within(dialog).getByRole('button', { name: 'Print voucher PV000001' }))
    expect(
      await screen.findByText('Could not print: Printer “Counter” is not available')
    ).toBeTruthy()
    voucherFails = false
    await user.click(within(dialog).getByRole('button', { name: 'Print voucher PV000001' }))
    expect(await screen.findByText('Voucher PV000001 sent to the printer.')).toBeTruthy()
    expect(fakeBackend.callsTo('suppliers:print-payment-voucher').at(-1)).toEqual({
      supplierPaymentId: 1
    })
  })

  it('does not ask for an end date before the start date', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('suppliers:get-statement', () => ({
      ...STATEMENT,
      from: null,
      entries: [],
      broughtForwardMinor: 0,
      closingBalanceMinor: 0,
      totals: { billedMinor: 0, paidMinor: 0, creditedMinor: 0, otherMinor: 0 }
    }))
    renderApp('/suppliers')

    await user.click(await screen.findByRole('button', { name: 'Statement for Anand Wholesale' }))
    const dialog = await screen.findByRole('dialog', { name: 'Statement for Anand Wholesale' })
    expect(await within(dialog).findByText('Nothing in these dates')).toBeTruthy()
    const calls = fakeBackend.callsTo('suppliers:get-statement').length

    const to = within(dialog).getByLabelText(/^To/)
    await user.clear(to)
    await user.type(to, '2026-10-01')
    await user.type(within(dialog).getByLabelText(/From/), '2026-10-10')
    expect(await within(dialog).findByText('The end date is before the start date')).toBeTruthy()
    expect(
      fakeBackend
        .callsTo('suppliers:get-statement')
        .slice(calls)
        .some((input) => (input as { from?: string }).from === '2026-10-10')
    ).toBe(false)
  })
})

describe('Supplier dues and Pay supplier (M15-17)', () => {
  const bill = (overrides: Partial<SupplierBill> & Pick<SupplierBill, 'goodsReceiptId'>) => {
    const totalMinor = overrides.totalMinor ?? 0
    return {
      receiptNumber: `GRN00000${overrides.goodsReceiptId}`,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      postedAt: Date.UTC(2026, 9, 1, 6, 30),
      dueDate: null,
      overdue: false,
      goodsMinor: overrides.goodsMinor ?? totalMinor,
      gstMinor: 0,
      roundOffMinor: 0,
      totalMinor,
      gstNotIncluded: false,
      paidMinor: 0,
      outstandingMinor: 0,
      paymentStatus: 'unpaid' as const,
      ...overrides
    }
  }
  const BILLS: SupplierBill[] = [
    bill({
      goodsReceiptId: 1,
      supplierInvoiceNumber: 'AW/2201',
      dueDate: '2026-10-16',
      overdue: true,
      totalMinor: 5_000_00,
      outstandingMinor: 5_000_00
    }),
    bill({
      goodsReceiptId: 2,
      postedAt: Date.UTC(2026, 9, 12, 6, 30),
      dueDate: '2099-01-15',
      totalMinor: 13_500_00,
      outstandingMinor: 13_500_00
    })
  ]

  it('shows what is owed and overdue, and filters by it', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    renderApp('/suppliers')

    const row = (await screen.findByText('Anand Wholesale')).closest('tr')
    expect(row?.textContent).toContain('₹18,500.00')
    expect(row?.textContent).toContain('₹5,000.00')

    await user.selectOptions(screen.getByLabelText('Dues'), 'Has overdue bills')
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:list').at(-1)).toMatchObject({ dues: 'overdue' })
    )
  })

  it('records a payment against the ticked bills, oldest first', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('suppliers:list-bills', () => BILLS)
    fakeBackend.on('suppliers:print-payment-voucher', () => {
      throw new AppError('NOT_FOUND', 'Printer “Counter” is not available.')
    })
    fakeBackend.on('suppliers:record-payment', (input) => ({
      payment: {
        supplierPaymentId: 3,
        paymentNumber: 'PV000003',
        supplierId: 1,
        supplierName: 'Anand Wholesale',
        paidAt: Date.UTC(2026, 9, 19, 6, 30),
        paidOn: input.paidOn,
        method: input.method,
        amountMinor: input.amountMinor,
        reference: input.reference,
        note: input.note,
        recordedAt: Date.UTC(2026, 9, 19, 6, 30),
        recordedByName: 'Ravi Kumar',
        allocatedMinor: 0,
        reversed: false,
        allocations: [],
        reversal: null
      },
      balanceMinor: 0
    }))
    renderApp('/suppliers')

    await user.click(await screen.findByRole('button', { name: 'Pay Anand Wholesale' }))
    const dialog = await screen.findByRole('dialog', { name: 'Pay Anand Wholesale' })
    const first = await within(dialog).findByLabelText(/GRN000001/)
    expect(within(dialog).getByText('Overdue')).toBeTruthy()

    // Ticking bills fills in the amount.
    await user.click(first)
    await user.click(within(dialog).getByLabelText(/GRN000002/))
    expect((within(dialog).getByLabelText(/Amount paid/) as HTMLInputElement).value).toBe(
      '18500.00'
    )

    // A smaller amount pays the oldest bill in full and part of the next.
    const amount = within(dialog).getByLabelText(/Amount paid/)
    await user.clear(amount)
    await user.type(amount, '7000')
    expect(within(dialog).getByRole('status').textContent).toBe('Pays ₹7,000.00 of bills.')
    expect(within(dialog).getByText('part')).toBeTruthy()

    // A cheque needs its number.
    await user.selectOptions(within(dialog).getByLabelText(/Paid by/), 'Cheque')
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }))
    expect(await within(dialog).findByText('Enter the cheque number')).toBeTruthy()
    expect(fakeBackend.callsTo('suppliers:record-payment')).toHaveLength(0)

    await user.type(within(dialog).getByLabelText(/Cheque number/), '004512')
    expect((await axe.run(dialog)).violations).toEqual([])
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }))
    await waitFor(() => expect(fakeBackend.callsTo('suppliers:record-payment')).toHaveLength(1))
    expect(fakeBackend.callsTo('suppliers:record-payment')[0]).toEqual({
      requestKey: expect.any(String),
      supplierId: 1,
      amountMinor: 7_000_00,
      method: 'cheque',
      paidOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      reference: '004512',
      note: null,
      allocations: [
        { goodsReceiptId: 1, amountMinor: 5_000_00 },
        { goodsReceiptId: 2, amountMinor: 2_000_00 }
      ]
    })
    expect(
      await screen.findByText('Payment PV000003 of ₹7,000.00 to Anand Wholesale was recorded.')
    ).toBeTruthy()
    // The voucher prints straight after; failing to print leaves the payment saved.
    expect(
      await screen.findByText(/The payment is saved, but its voucher did not print/)
    ).toBeTruthy()
    expect(fakeBackend.callsTo('suppliers:print-payment-voucher')).toEqual([
      { supplierPaymentId: 3 }
    ])
  })

  it('keeps a payment with no bills ticked on account', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('suppliers:list-bills', () => [])
    renderApp('/suppliers')

    await user.click(await screen.findByRole('button', { name: 'Pay Anand Wholesale' }))
    const dialog = await screen.findByRole('dialog', { name: 'Pay Anand Wholesale' })
    expect(await within(dialog).findByText(/No unpaid bills/)).toBeTruthy()
    await user.type(within(dialog).getByLabelText(/Amount paid/), '500')
    expect(within(dialog).getByRole('status').textContent).toBe('All ₹500.00 stays on account.')

    // Without the voucher option, nothing is printed.
    fakeBackend.on('suppliers:record-payment', () => ({
      payment: { supplierPaymentId: 4, paymentNumber: 'PV000004' } as SupplierPaymentDetail,
      balanceMinor: 0
    }))
    await user.click(within(dialog).getByLabelText(/Print a payment voucher/))
    await user.click(within(dialog).getByRole('button', { name: 'Record payment' }))
    expect(await screen.findByText(/Payment PV000004 of ₹500.00/)).toBeTruthy()
    expect(fakeBackend.callsTo('suppliers:print-payment-voucher')).toHaveLength(0)
  })

  it('marks an older bill whose total excludes GST in the pay dialog', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('suppliers:list-bills', () => [
      BILLS[0]!,
      { ...BILLS[1]!, gstNotIncluded: true }
    ])
    renderApp('/suppliers')

    await user.click(await screen.findByRole('button', { name: 'Pay Anand Wholesale' }))
    const dialog = await screen.findByRole('dialog', { name: 'Pay Anand Wholesale' })
    await within(dialog).findByLabelText(/GRN000001/)
    expect(within(dialog).getAllByText('GST not included')).toHaveLength(1)
    expect(
      within(
        within(dialog)
          .getByText(/GRN000002/)
          .closest('label')!
      ).getByText('GST not included')
    ).toBeTruthy()
  })

  it('is not offered to someone who cannot pay suppliers', async () => {
    serveSuppliers()
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('inventory_operator') }
    renderApp('/suppliers')
    await screen.findByRole('button', { name: 'Statement for Anand Wholesale' })
    expect(screen.queryByRole('button', { name: 'Pay Anand Wholesale' })).toBeNull()
  })
})

describe('Goods received list: payment status (M15-11)', () => {
  it('shows whether each posted receipt is paid, and nothing for a draft', async () => {
    serveSuppliers()
    fakeBackend.on('purchases:list-orders', () => ({ items: [], total: 0 }))
    const receipt = {
      supplierId: 1,
      supplierName: 'Anand Wholesale',
      orderNumber: null,
      supplierInvoiceNumber: null,
      occurredAt: Date.UTC(2026, 9, 18, 5, 0),
      lineCount: 1,
      totalMinor: 30_000
    }
    fakeBackend.on('purchases:list-receipts', () => ({
      items: [
        {
          ...receipt,
          goodsReceiptId: 1,
          receiptNumber: 'GRN000001',
          status: 'posted',
          paymentStatus: 'part_paid',
          paymentDueDate: '2099-01-15'
        },
        {
          ...receipt,
          goodsReceiptId: 2,
          receiptNumber: 'GRN000002',
          status: 'posted',
          paymentStatus: 'paid',
          paymentDueDate: '2026-11-02'
        },
        {
          ...receipt,
          goodsReceiptId: 3,
          receiptNumber: 'GRN000003',
          status: 'draft',
          paymentStatus: null,
          paymentDueDate: null
        },
        {
          ...receipt,
          goodsReceiptId: 4,
          receiptNumber: 'GRN000004',
          status: 'posted',
          paymentStatus: 'unpaid',
          paymentDueDate: '2020-01-31'
        }
      ],
      total: 4
    }))
    renderApp('/purchases?tab=receipts')

    const table = await screen.findByRole('table')
    const row = (number: string) => within(table).getByText(number).closest('tr')!
    await within(table).findByText('GRN000001')
    expect(within(row('GRN000001')).getByText('Part-paid')).toBeTruthy()
    expect(within(row('GRN000001')).getByText('Due 2099-01-15')).toBeTruthy()
    // M15-15: past its due date with something still to pay.
    expect(within(row('GRN000004')).getByText('Overdue')).toBeTruthy()
    expect(within(row('GRN000004')).getByText('Due 2020-01-31')).toBeTruthy()
    // A paid bill shows no due date.
    expect(within(row('GRN000002')).queryByText(/^Due/)).toBeNull()
    expect(within(row('GRN000002')).getByText('Paid')).toBeTruthy()
    expect(within(row('GRN000003')).queryByText(/paid/i)).toBeNull()
  })
})

describe('Purchases screen (M15-02 to M15-06)', () => {
  function servePurchases(): void {
    serveSuppliers()
    fakeBackend.on('purchases:list-orders', () => ({
      items: [
        {
          purchaseOrderId: ORDER.purchaseOrderId,
          orderNumber: ORDER.orderNumber,
          status: 'confirmed',
          supplierId: 1,
          supplierName: 'Anand Wholesale',
          createdAt: ORDER.createdAt,
          lineCount: 1,
          totalMinor: ORDER.totalMinor
        }
      ],
      total: 1
    }))
    fakeBackend.on('purchases:list-receipts', () => ({ items: [], total: 0 }))
    fakeBackend.on('purchases:get-order', () => ORDER)
    fakeBackend.on('products:search', () => [SOAP])
  }

  it('lists orders with their status and opens one to show what is still to come', async () => {
    const user = userEvent.setup()
    servePurchases()
    renderApp('/purchases')

    expect(await screen.findByText('PO000005')).toBeTruthy()
    expect(within(screen.getByRole('table')).getByText('Confirmed')).toBeTruthy()

    await user.click(screen.getByText('PO000005'))
    const dialog = await screen.findByRole('dialog', { name: 'Order PO000005' })
    expect(await within(dialog).findByText('Still to come')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Receive goods' })).toBeTruthy()
    // Goods have arrived, so the order can only be closed, not cancelled.
    expect(within(dialog).queryByRole('button', { name: 'Cancel order' })).toBeNull()
  })

  it('writes an order in minor units and thousandths, and confirms it', async () => {
    const user = userEvent.setup()
    servePurchases()
    fakeBackend.on('purchases:save-order', () => ORDER)
    renderApp('/purchases')
    await screen.findByText('PO000005')

    await user.click(screen.getByRole('button', { name: 'New purchase order' }))
    const dialog = await screen.findByRole('dialog', { name: 'New purchase order' })

    // Nothing is saved until the form is complete.
    await user.click(within(dialog).getByRole('button', { name: 'Save and confirm' }))
    expect(await within(dialog).findByText('Choose a supplier')).toBeTruthy()
    expect(fakeBackend.callsTo('purchases:save-order')).toHaveLength(0)

    await user.selectOptions(await within(dialog).findByLabelText(/Supplier/), '1')
    await user.type(within(dialog).getByLabelText(/Add an item/), 'soap')
    await user.click(await within(dialog).findByRole('button', { name: /Neem Soap/ }))

    await user.click(within(dialog).getByRole('button', { name: 'Save and confirm' }))
    expect(await within(dialog).findByText('Enter a quantity')).toBeTruthy()

    await user.type(within(dialog).getByLabelText('Quantity (pcs)'), '24')
    await user.type(within(dialog).getByLabelText('Cost per pcs'), '32.5')
    expect(within(dialog).getAllByText('₹780.00')).toHaveLength(2)
    await user.click(within(dialog).getByRole('button', { name: 'Save and confirm' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('purchases:save-order')).toEqual([
        {
          supplierId: 1,
          notes: null,
          lines: [{ variantId: SOAP.variantId, quantityMilli: 24_000, unitCostMinor: 3250 }],
          confirm: true
        }
      ])
    )
  })

  it('adds a supplier from the order form and chooses it at once', async () => {
    const user = userEvent.setup()
    servePurchases()
    fakeBackend.on('suppliers:create', (input) => ({
      ...SUPPLIER,
      supplierId: 7,
      ...input,
      paymentTermsDays: input.paymentTermsDays ?? null,
      documentCount: 0,
      active: true
    }))
    renderApp('/purchases')
    await screen.findByText('PO000005')
    await user.click(screen.getByRole('button', { name: 'New purchase order' }))
    const dialog = await screen.findByRole('dialog', { name: 'New purchase order' })

    await user.click(await within(dialog).findByRole('button', { name: 'New supplier' }))
    const add = await screen.findByRole('dialog', { name: 'Add supplier' })
    await user.type(within(add).getByLabelText(/Supplier name/), 'Balaji Traders')
    await user.click(within(add).getByRole('button', { name: 'Add supplier' }))

    await waitFor(() =>
      expect((within(dialog).getByLabelText(/Supplier/) as HTMLSelectElement).value).toBe('7')
    )
  })

  it('adds a product from the order form and puts it on the order', async () => {
    const user = userEvent.setup()
    servePurchases()
    fakeBackend.on('products:create', (input) => ({
      productId: 40,
      name: input.name,
      categoryId: null,
      taxClassId: input.taxClassId,
      hsnCode: null,
      tracksInventory: true,
      returnable: true,
      active: true,
      createdAt: 0,
      updatedAt: 0,
      variants: [
        {
          variantId: SOAP.variantId,
          variantName: null,
          sku: SOAP.sku,
          unitCode: 'pcs',
          sellingPriceMinor: 4500,
          mrpMinor: null,
          costPriceMinor: null,
          reorderLevelMilli: null,
          barcodes: [],
          active: true,
          onHandMilli: 0,
          hasHistory: false
        }
      ]
    }))
    renderApp('/purchases')
    await screen.findByText('PO000005')
    await user.click(screen.getByRole('button', { name: 'New purchase order' }))
    const dialog = await screen.findByRole('dialog', { name: 'New purchase order' })

    await user.click(await within(dialog).findByRole('button', { name: 'New product' }))
    const add = await screen.findByRole('dialog', { name: 'Add product' })
    await user.type(await within(add).findByLabelText(/^Product name/), 'Neem Soap')
    await user.type(within(add).getByLabelText(/^Selling price/), '45')
    await user.click(within(add).getByRole('button', { name: 'Add product' }))

    expect(await within(dialog).findByLabelText('Quantity (pcs)')).toBeTruthy()
    expect(within(dialog).getByText('SOAP-100')).toBeTruthy()
  })

  it('receives goods against an order, prefilled with what is outstanding', async () => {
    const user = userEvent.setup()
    servePurchases()
    const saved: GoodsReceiptDetail = {
      goodsReceiptId: 9,
      receiptNumber: 'GRN000009',
      status: 'posted',
      supplierId: 1,
      supplierName: 'Anand Wholesale',
      purchaseOrderId: ORDER.purchaseOrderId,
      orderNumber: ORDER.orderNumber,
      supplierInvoiceNumber: 'AW-1042',
      supplierInvoiceDate: null,
      createdByName: 'Ravi Kumar',
      createdAt: Date.UTC(2026, 9, 19, 5, 0),
      postedAt: Date.UTC(2026, 9, 19, 5, 0),
      postedByName: 'Ravi Kumar',
      paymentDueDate: '2026-11-03',
      goodsMinor: 44_800,
      gstMinor: 0,
      roundOffMinor: 0,
      totalMinor: 44_800,
      gstMissingLines: 0,
      gstNotIncluded: false,
      lines: []
    }
    fakeBackend.on('purchases:save-receipt', () => saved)
    fakeBackend.on('purchases:get-receipt', () => saved)
    renderApp('/purchases')

    await user.click(await screen.findByText('PO000005'))
    const detail = await screen.findByRole('dialog', { name: 'Order PO000005' })
    await user.click(await within(detail).findByRole('button', { name: 'Receive goods' }))

    const dialog = await screen.findByRole('dialog', { name: 'Receive goods for PO000005' })
    expect(within(dialog).getByLabelText('Quantity (pcs)')).toHaveProperty('value', '14')
    expect(within(dialog).getByLabelText('Cost per pcs')).toHaveProperty('value', '32.00')

    await user.type(within(dialog).getByLabelText(/Supplier bill number/), 'AW-1042')
    await user.click(within(dialog).getByRole('button', { name: 'Post and add to stock' }))

    // Posting asks first, because a posted receipt cannot be edited.
    const confirm = await screen.findByRole('dialog', { name: 'Add these goods to stock?' })
    expect(fakeBackend.callsTo('purchases:save-receipt')).toHaveLength(0)
    await user.click(within(confirm).getByRole('button', { name: 'Add to stock' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('purchases:save-receipt')).toEqual([
        {
          supplierId: 1,
          purchaseOrderId: 5,
          supplierInvoiceNumber: 'AW-1042',
          supplierInvoiceDate: null,
          lines: [
            {
              variantId: SOAP.variantId,
              quantityMilli: 14_000,
              unitCostMinor: 3200,
              gstRateBp: null
            }
          ],
          roundOffMinor: 0,
          post: true,
          updateCosts: false
        }
      ])
    )
    expect(await screen.findByText(/GRN000009 was posted/)).toBeTruthy()
  })

  it('offers the item’s GST rate on a received line and sends what is typed', async () => {
    const user = userEvent.setup()
    servePurchases()
    fakeBackend.on('purchases:get-order', () => ({
      ...ORDER,
      lines: ORDER.lines.map((l) => ({ ...l, gstRateBp: 1800 }))
    }))
    fakeBackend.on('purchases:save-receipt', () => {
      throw new Error('stop')
    })
    renderApp('/purchases')

    await user.click(await screen.findByText('PO000005'))
    const detail = await screen.findByRole('dialog', { name: 'Order PO000005' })
    await user.click(await within(detail).findByRole('button', { name: 'Receive goods' }))
    const dialog = await screen.findByRole('dialog', { name: 'Receive goods for PO000005' })

    const gst = within(dialog).getByLabelText(/GST %/)
    expect(gst).toHaveProperty('value', '18')
    await user.clear(gst)
    await user.type(gst, '12.5')
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('purchases:save-receipt')).toEqual([
        expect.objectContaining({
          lines: [expect.objectContaining({ gstRateBp: 1250 })],
          post: false
        })
      ])
    )
  })

  it('shows GST summary while typing, sends round-off, and keeps it when editing a draft', async () => {
    const user = userEvent.setup()
    const OIL: ItemLookup = {
      variantId: 12,
      productId: 3,
      name: 'Groundnut Oil',
      sku: 'OIL-1L',
      unitCode: 'l',
      allowsFraction: true,
      sellingPriceMinor: 20_000,
      mrpMinor: null,
      taxClassId: 99,
      tracksInventory: true,
      onHandMilli: 0
    }
    serveSuppliers()
    fakeBackend.on('purchases:list-orders', () => ({ items: [], total: 0 }))
    fakeBackend.on('purchases:list-receipts', () => ({ items: [], total: 0 }))
    fakeBackend.on('products:search', ({ query }) =>
      query.toLowerCase().includes('oil') ? [OIL] : [SOAP]
    )
    const saved: GoodsReceiptDetail = {
      goodsReceiptId: 12,
      receiptNumber: 'GRN000012',
      status: 'draft',
      supplierId: 1,
      supplierName: 'Anand Wholesale',
      purchaseOrderId: null,
      orderNumber: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      createdByName: 'Ravi Kumar',
      createdAt: Date.UTC(2026, 9, 19, 5, 0),
      postedAt: null,
      postedByName: null,
      paymentDueDate: null,
      goodsMinor: 20_000,
      gstMinor: 3600,
      roundOffMinor: -40,
      totalMinor: 23_560,
      gstMissingLines: 0,
      gstNotIncluded: false,
      lines: [
        {
          lineNumber: 1,
          variantId: SOAP.variantId,
          name: SOAP.name,
          sku: SOAP.sku,
          unitCode: 'pcs',
          allowsFraction: false,
          quantityMilli: 2000,
          unitCostMinor: 10_000,
          totalMinor: 20_000,
          gstRateBp: 1800,
          gstMinor: 3600
        }
      ]
    }
    fakeBackend.on('purchases:save-receipt', () => saved)
    fakeBackend.on('purchases:get-receipt', () => saved)
    renderApp('/purchases')

    await user.click(await screen.findByRole('button', { name: 'Receive without order' }))
    const dialog = await screen.findByRole('dialog', { name: 'Receive goods without an order' })
    await user.selectOptions(await within(dialog).findByRole('combobox', { name: /Supplier/ }), '1')
    const search = within(dialog).getByLabelText(/Add an item/)
    await user.type(search, 'soap')
    await user.click(await within(dialog).findByRole('button', { name: /Neem Soap/ }))

    // Cost per field and line total label say "Before GST".
    expect(within(dialog).getAllByText('Before GST')).toHaveLength(2)

    await user.type(within(dialog).getByLabelText('Quantity (pcs)'), '2')
    await user.type(within(dialog).getByLabelText('Cost per pcs'), '100')
    const gst = within(dialog).getByLabelText(/GST %/)
    await user.clear(gst)
    await user.type(gst, '18')

    expect(within(dialog).getByText('Goods').nextSibling?.textContent).toBe('₹200.00')
    expect(within(dialog).getByText('GST').nextSibling?.textContent).toBe('₹36.00')
    expect(within(dialog).getByText('Bill total').nextSibling?.textContent).toBe('₹236.00')

    const roundOff = within(dialog).getByLabelText(/Round-off/)
    expect(within(dialog).getByText("To match the supplier's bill, for example -0.40")).toBeTruthy()
    await user.type(roundOff, '-0.40')
    expect(within(dialog).getByText('Bill total').nextSibling?.textContent).toBe('₹235.60')

    // Missing GST % lines are counted.
    await user.clear(gst)
    expect(within(dialog).getByText('GST % missing on 1 line')).toBeTruthy()
    await user.type(search, 'oil')
    await user.click(await within(dialog).findByRole('button', { name: /Groundnut Oil/ }))
    await user.type(within(dialog).getByLabelText('Quantity (l)'), '1')
    await user.type(within(dialog).getByLabelText('Cost per l'), '50')
    expect(within(dialog).getByText('GST % missing on 2 lines')).toBeTruthy()

    // Remove second item, put 18% back, and save draft.
    await user.click(within(dialog).getByRole('button', { name: 'Remove Groundnut Oil' }))
    await user.type(within(dialog).getByLabelText(/GST %/), '18')
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('purchases:save-receipt').at(-1)).toMatchObject({
        roundOffMinor: -40,
        lines: [
          {
            variantId: SOAP.variantId,
            quantityMilli: 2000,
            unitCostMinor: 10_000,
            gstRateBp: 1800
          }
        ],
        post: false
      })
    )

    // Saved receipt view opens with GST columns, summary, and editing keeps the round-off.
    const detailDialog = await screen.findByRole('dialog', { name: 'Receipt GRN000012' })
    expect(within(detailDialog).getByRole('columnheader', { name: 'Before GST' })).toBeTruthy()
    expect(within(detailDialog).getByRole('columnheader', { name: 'GST %' })).toBeTruthy()
    expect(within(detailDialog).getByRole('columnheader', { name: 'GST' })).toBeTruthy()
    expect(within(detailDialog).getByText('Round-off').nextSibling?.textContent).toBe('-₹0.40')
    expect(within(detailDialog).getByText('Bill total').nextSibling?.textContent).toBe('₹235.60')

    await user.click(within(detailDialog).getByRole('button', { name: 'Edit' }))
    const editDialog = await screen.findByRole('dialog', { name: 'Edit receipt GRN000012' })
    expect(within(editDialog).getByLabelText(/Round-off/)).toHaveProperty('value', '-0.40')
    await user.click(within(editDialog).getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(fakeBackend.callsTo('purchases:save-receipt')).toHaveLength(2))
    expect(fakeBackend.callsTo('purchases:save-receipt').at(-1)).toMatchObject({
      goodsReceiptId: 12,
      roundOffMinor: -40
    })
  })

  it('shows the old form and sends no roundOffMinor when the shop has no GSTIN', async () => {
    const user = userEvent.setup()
    servePurchases()
    fakeBackend.on('store:get-profile', () => ({
      ...STORE,
      taxRegistrationNumber: null
    }))
    fakeBackend.on('purchases:save-receipt', () => {
      throw new Error('stop')
    })
    renderApp('/purchases')

    await user.click(await screen.findByRole('button', { name: 'Receive without order' }))
    const dialog = await screen.findByRole('dialog', { name: 'Receive goods without an order' })
    await user.selectOptions(await within(dialog).findByRole('combobox', { name: /Supplier/ }), '1')
    await user.type(within(dialog).getByLabelText(/Add an item/), 'soap')
    await user.click(await within(dialog).findByRole('button', { name: /Neem Soap/ }))

    expect(within(dialog).queryByLabelText(/Round-off/)).toBeNull()
    expect(within(dialog).queryByLabelText(/GST %/)).toBeNull()
    expect(within(dialog).queryByText('Before GST')).toBeNull()
    expect(within(dialog).getByText('Line total')).toBeTruthy()

    await user.type(within(dialog).getByLabelText('Quantity (pcs)'), '2')
    await user.type(within(dialog).getByLabelText('Cost per pcs'), '100')
    expect(within(dialog).getByText(/Receipt total/)).toBeTruthy()
    expect(within(dialog).queryByText('Bill total')).toBeNull()

    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(fakeBackend.callsTo('purchases:save-receipt')).toHaveLength(1))
    expect(fakeBackend.callsTo('purchases:save-receipt')[0]).not.toHaveProperty('roundOffMinor')
  })

  it('shows the gstNotIncluded note on pre-B1 receipts and "before GST" on purchase orders', async () => {
    const user = userEvent.setup()
    servePurchases()
    const preB1: GoodsReceiptDetail = {
      goodsReceiptId: 15,
      receiptNumber: 'GRN000015',
      status: 'posted',
      supplierId: 1,
      supplierName: 'Anand Wholesale',
      purchaseOrderId: null,
      orderNumber: null,
      supplierInvoiceNumber: 'OLD-5',
      supplierInvoiceDate: null,
      createdByName: 'Ravi Kumar',
      createdAt: Date.UTC(2026, 9, 1, 5, 0),
      postedAt: Date.UTC(2026, 9, 1, 5, 0),
      postedByName: 'Ravi Kumar',
      paymentDueDate: null,
      goodsMinor: 388_700,
      gstMinor: 0,
      roundOffMinor: 0,
      totalMinor: 388_700,
      gstMissingLines: 0,
      gstNotIncluded: true,
      lines: [
        {
          lineNumber: 1,
          variantId: SOAP.variantId,
          name: SOAP.name,
          sku: SOAP.sku,
          unitCode: 'pcs',
          allowsFraction: false,
          quantityMilli: 1000,
          unitCostMinor: 388_700,
          totalMinor: 388_700,
          gstRateBp: 500,
          gstMinor: 0
        }
      ]
    }
    fakeBackend.on('purchases:list-receipts', () => ({
      items: [
        {
          goodsReceiptId: preB1.goodsReceiptId,
          receiptNumber: preB1.receiptNumber,
          status: preB1.status,
          supplierId: preB1.supplierId,
          supplierName: preB1.supplierName,
          orderNumber: null,
          supplierInvoiceNumber: preB1.supplierInvoiceNumber,
          occurredAt: preB1.postedAt!,
          lineCount: 1,
          totalMinor: preB1.totalMinor,
          paymentStatus: 'unpaid',
          paymentDueDate: null
        }
      ],
      total: 1
    }))
    fakeBackend.on('purchases:get-receipt', () => preB1)
    renderApp('/purchases')

    await user.click(await screen.findByText('PO000005'))
    const orderDialog = await screen.findByRole('dialog', { name: 'Order PO000005' })
    expect(await within(orderDialog).findByText(/Order total \(before GST\)/)).toBeTruthy()
    await user.click(within(orderDialog).getByRole('button', { name: 'Close window' }))

    await user.click(screen.getByRole('tab', { name: 'Goods received' }))
    await user.click(await screen.findByText('GRN000015'))
    const receiptDialog = await screen.findByRole('dialog', { name: 'Receipt GRN000015' })
    expect(
      await within(receiptDialog).findByText(
        'GST not included. This bill was received before StorePro added GST to supplier bills.'
      )
    ).toBeTruthy()
  })

  it('hides ordering and receiving from someone who can only view purchases', async () => {
    servePurchases()
    fakeBackend.authState = {
      status: 'signed-in',
      user: userWithRole('inventory_operator', { permissions: ['purchase.view'] })
    }
    renderApp('/purchases')
    await screen.findByText('PO000005')
    expect(screen.queryByRole('button', { name: 'New purchase order' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Receive without order' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Cost history' })).toBeTruthy()
  })
})

describe('purchasing accessibility', () => {
  async function violations(): Promise<string[]> {
    const results = await axe.run(document.body, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
      },
      rules: { 'color-contrast': { enabled: false } }
    })
    return results.violations.map(
      (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`
    )
  }

  it('the suppliers and purchases screens, and the order form, have no axe violations', async () => {
    const user = userEvent.setup()
    serveSuppliers()
    fakeBackend.on('purchases:list-orders', () => ({ items: [], total: 0 }))
    fakeBackend.on('purchases:list-receipts', () => ({ items: [], total: 0 }))
    fakeBackend.on('products:search', () => [SOAP])

    const suppliers = renderApp('/suppliers')
    await screen.findByText('Anand Wholesale')
    expect(await violations()).toEqual([])
    suppliers.unmount()

    renderApp('/purchases')
    await screen.findByText('No purchase orders yet')
    expect(await violations()).toEqual([])

    await user.click(screen.getByRole('button', { name: 'New purchase order' }))
    const dialog = await screen.findByRole('dialog', { name: 'New purchase order' })
    await user.type(await within(dialog).findByLabelText(/Add an item/), 'soap')
    await user.click(await within(dialog).findByRole('button', { name: /Neem Soap/ }))
    await within(dialog).findByLabelText('Quantity (pcs)')
    expect(await violations()).toEqual([])
  })
})
