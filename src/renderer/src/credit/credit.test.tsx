import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import type { CreditSettings, CustomerListItem } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const customer = (overrides: Partial<CustomerListItem>): CustomerListItem => ({
  customerId: 1,
  name: 'Meena Stores',
  phone: null,
  email: null,
  address: null,
  taxRegistrationNumber: null,
  active: true,
  allowCredit: false,
  creditLimitMinor: null,
  saleCount: 0,
  lastPurchaseAt: null,
  priceListId: null,
  priceListName: null,
  balanceMinor: 0,
  overdueMinor: 0,
  ...overrides
})

const MEENA = customer({})
const RAVI = customer({
  customerId: 2,
  name: 'Ravi Kumar',
  allowCredit: true,
  creditLimitMinor: 5_000_00
})
const ANAND = customer({ customerId: 3, name: 'Anand Traders', allowCredit: true })

function serve(settings: CreditSettings = { defaultLimitMinor: 2_000_00, overdueDays: 30 }): void {
  fakeBackend.on('customers:list', () => ({ items: [MEENA, RAVI, ANAND], total: 3 }))
  fakeBackend.on('credit:get-settings', () => settings)
}

describe('Customer credit (M17-05)', () => {
  it('shows each customer’s credit limit, their own or the store default', async () => {
    serve()
    renderApp('/customers')
    const table = await screen.findByRole('table', { name: 'Customers' })
    const row = async (name: string) => (await within(table).findByText(name)).closest('tr')!
    expect(within(await row('Meena Stores')).getByText('No credit')).toBeTruthy()
    expect((await row('Ravi Kumar')).textContent).toContain('₹5,000.00')
    await waitFor(async () =>
      expect((await row('Anand Traders')).textContent).toContain('₹2,000.00 default')
    )
  })

  it('allows a customer credit with a limit of their own, or the store default', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('customers:set-credit', (input) => ({ ...MEENA, ...input }))
    renderApp('/customers')

    await user.click(await screen.findByRole('button', { name: 'Credit for Meena Stores' }))
    const dialog = await screen.findByRole('dialog', { name: 'Credit for Meena Stores' })
    await user.click(await within(dialog).findByLabelText(/Allow Meena Stores to buy on credit/))
    await user.click(within(dialog).getByRole('radio', { name: /A limit of their own/ }))

    // A limit is needed.
    await user.click(within(dialog).getByRole('button', { name: 'Save credit' }))
    expect(await within(dialog).findAllByText('Enter a limit above zero')).not.toHaveLength(0)
    expect(fakeBackend.callsTo('customers:set-credit')).toHaveLength(0)

    await user.type(within(dialog).getByLabelText(/^Credit limit/), '7500')
    expect((await axe.run(dialog)).violations).toEqual([])
    await user.click(within(dialog).getByRole('button', { name: 'Save credit' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:set-credit')).toEqual([
        { customerId: 1, allowCredit: true, creditLimitMinor: 7_500_00 }
      ])
    )
    expect(await screen.findByText('Meena Stores can now buy on credit.')).toBeTruthy()

    // With the store default chosen, no limit of their own is sent.
    await user.click(await screen.findByRole('button', { name: 'Credit for Meena Stores' }))
    const again = await screen.findByRole('dialog', { name: 'Credit for Meena Stores' })
    await user.click(await within(again).findByLabelText(/Allow Meena Stores to buy on credit/))
    await user.click(within(again).getByRole('radio', { name: /The store default: ₹2,000.00/ }))
    expect(within(again).queryByLabelText(/^Credit limit/)).toBeNull()
    await user.click(within(again).getByRole('button', { name: 'Save credit' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:set-credit').at(-1)).toEqual({
        customerId: 1,
        allowCredit: true,
        creditLimitMinor: null
      })
    )
  })

  it('asks for a limit of their own when the store has no default', async () => {
    const user = userEvent.setup()
    serve({ defaultLimitMinor: null, overdueDays: 30 })
    renderApp('/customers')
    await user.click(await screen.findByRole('button', { name: 'Credit for Meena Stores' }))
    const dialog = await screen.findByRole('dialog', { name: 'Credit for Meena Stores' })
    await user.click(await within(dialog).findByLabelText(/Allow Meena Stores to buy on credit/))
    expect(within(dialog).queryByRole('radio')).toBeNull()
    expect(within(dialog).getByLabelText(/^Credit limit/)).toBeTruthy()
  })

  it('stops credit, keeping the limit for next time', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('customers:set-credit', (input) => ({ ...RAVI, ...input }))
    renderApp('/customers')
    await user.click(await screen.findByRole('button', { name: 'Credit for Ravi Kumar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Credit for Ravi Kumar' })
    await user.click(await within(dialog).findByLabelText(/Allow Ravi Kumar to buy on credit/))
    await user.click(within(dialog).getByRole('button', { name: 'Save credit' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:set-credit')).toEqual([
        { customerId: 2, allowCredit: false, creditLimitMinor: 5_000_00 }
      ])
    )
    expect(await screen.findByText('Ravi Kumar can no longer buy on credit.')).toBeTruthy()
  })

  it('asks a manager to approve when a cashier changes it', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    fakeBackend.on('customers:set-credit', (input) => {
      if (!input.overrideId) {
        throw new AppError('FORBIDDEN', 'Manager approval required', {
          permission: 'credit.override',
          overridable: true
        })
      }
      return { ...MEENA, ...input }
    })
    fakeBackend.on('auth:approve-override', () => ({
      overrideId: 'ovr-credit-1',
      approvedBy: 'Ravi Kumar',
      expiresAt: Date.UTC(2026, 9, 20, 12, 15)
    }))
    renderApp('/customers')

    await user.click(await screen.findByRole('button', { name: 'Credit for Meena Stores' }))
    const dialog = await screen.findByRole('dialog', { name: 'Credit for Meena Stores' })
    expect(
      await within(dialog).findByText('A manager will be asked to approve this change.')
    ).toBeTruthy()
    await user.click(within(dialog).getByLabelText(/Allow Meena Stores to buy on credit/))
    await user.click(within(dialog).getByRole('button', { name: 'Save credit' }))

    const approval = await screen.findByRole('dialog', { name: 'Manager approval needed' })
    await user.type(within(approval).getByLabelText("Approver's username"), 'owner')
    await user.type(within(approval).getByLabelText("Approver's password"), 'counter-top-42')
    await user.click(within(approval).getByRole('button', { name: 'Approve' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:set-credit').at(-1)).toEqual({
        customerId: 1,
        allowCredit: true,
        creditLimitMinor: null,
        overrideId: 'ovr-credit-1'
      })
    )
  })

  it('saves the store-wide credit settings', async () => {
    const user = userEvent.setup()
    fakeBackend.on('credit:get-settings', () => ({ defaultLimitMinor: null, overdueDays: 30 }))
    fakeBackend.on('credit:set-settings', (input) => input)
    renderApp('/settings')

    const limit = await screen.findByLabelText(/Default credit limit/)
    await user.type(limit, '5000')
    const days = screen.getByLabelText(/Overdue after/)
    await user.clear(days)
    await user.type(days, '400')
    await user.click(screen.getByRole('button', { name: 'Save credit settings' }))
    expect(await screen.findByText('Enter a whole number of days from 1 to 365')).toBeTruthy()

    await user.clear(days)
    await user.type(days, '45')
    await user.click(screen.getByRole('button', { name: 'Save credit settings' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('credit:set-settings')).toEqual([
        { defaultLimitMinor: 5_000_00, overdueDays: 45 }
      ])
    )
    expect(await screen.findByText('Credit settings saved.')).toBeTruthy()
  })
})

describe('Customer opening balance (M17-06)', () => {
  const OPENING = {
    customerCreditEntryId: 7,
    customerId: 1,
    amountMinor: 1_250_00,
    asOfDate: '2026-10-01',
    recordedAt: Date.UTC(2026, 9, 18, 5, 0),
    recordedByName: 'Ravi Kumar'
  }

  it('enters what a customer owes, or credit held for them as a negative amount', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('customers:get-opening-balance', () => null)
    fakeBackend.on('customers:set-opening-balance', (input) => ({ ...OPENING, ...input }))
    renderApp('/customers')

    await user.click(
      await screen.findByRole('button', { name: 'Opening balance for Meena Stores' })
    )
    const dialog = await screen.findByRole('dialog', { name: 'Opening balance for Meena Stores' })
    await within(dialog).findByLabelText(/Amount/)
    await user.click(within(dialog).getByRole('button', { name: 'Save opening balance' }))
    expect(await within(dialog).findAllByText('Enter an amount above zero')).not.toHaveLength(0)
    expect(fakeBackend.callsTo('customers:set-opening-balance')).toHaveLength(0)

    await user.type(within(dialog).getByLabelText(/Amount/), '300')
    await user.click(within(dialog).getByRole('radio', { name: /We hold credit for Meena Stores/ }))
    const date = within(dialog).getByLabelText(/Owed as of/)
    await user.clear(date)
    await user.type(date, '2026-10-01')
    expect((await axe.run(dialog)).violations).toEqual([])
    await user.click(within(dialog).getByRole('button', { name: 'Save opening balance' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:set-opening-balance')).toEqual([
        { customerId: 1, amountMinor: -300_00, asOfDate: '2026-10-01' }
      ])
    )
    expect(await screen.findByText('The opening balance for Meena Stores was saved.')).toBeTruthy()
  })

  it('shows the one already entered, and removes it only with a reason', async () => {
    const user = userEvent.setup()
    serve()
    let current: typeof OPENING | null = OPENING
    fakeBackend.on('customers:get-opening-balance', () => current)
    fakeBackend.on('customers:reverse-opening-balance', () => {
      current = null
    })
    renderApp('/customers')

    await user.click(
      await screen.findByRole('button', { name: 'Opening balance for Meena Stores' })
    )
    const dialog = await screen.findByRole('dialog', { name: 'Opening balance for Meena Stores' })
    expect(await within(dialog).findByText(/Meena Stores owed us/)).toBeTruthy()
    expect(within(dialog).getByText('₹1,250.00')).toBeTruthy()

    await user.click(within(dialog).getByRole('button', { name: 'Remove…' }))
    await user.click(within(dialog).getByRole('button', { name: 'Remove opening balance' }))
    expect(await within(dialog).findAllByText('Enter a reason')).not.toHaveLength(0)
    await user.type(within(dialog).getByLabelText(/Reason/), 'Typed the wrong amount')
    await user.click(within(dialog).getByRole('button', { name: 'Remove opening balance' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:reverse-opening-balance')).toEqual([
        { customerId: 1, reason: 'Typed the wrong amount' }
      ])
    )
    expect(await screen.findByRole('button', { name: 'Save opening balance' })).toBeTruthy()
  })

  it('is not offered to a cashier', async () => {
    serve()
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    renderApp('/customers')
    await screen.findByRole('button', { name: 'Credit for Meena Stores' })
    expect(screen.queryByRole('button', { name: /Opening balance/ })).toBeNull()
  })
})

describe('Pay on credit at the counter (M17-07)', () => {
  const SOAP = {
    variantId: 10,
    productId: 1,
    name: 'Neem Soap',
    sku: 'SOAP-100',
    unitCode: 'pcs',
    allowsFraction: false,
    sellingPriceMinor: 1_000_00,
    mrpMinor: null,
    taxClassId: 2,
    tracksInventory: false,
    onHandMilli: 0
  }

  async function billFor(user: ReturnType<typeof userEvent.setup>, customerName: string | null) {
    fakeBackend.on('products:find-by-barcode', () => SOAP)
    fakeBackend.on('customers:list', () => ({ items: [MEENA, RAVI], total: 2 }))
    renderApp('/billing')
    if (customerName) {
      await user.click(await screen.findByRole('button', { name: 'Add customer' }))
      const picker = await screen.findByRole('dialog', { name: 'Choose a customer' })
      await user.click(
        await within(picker).findByRole('button', { name: new RegExp(customerName) })
      )
    }
    await user.type(await screen.findByLabelText('Scan barcode or enter SKU'), 'SOAP{Enter}')
    await screen.findByRole('table', { name: 'Current bill items' })
    fireEvent.keyDown(window, { key: 'F12', code: 'F12' })
    return screen.findByRole('dialog', { name: 'Take payment' })
  }

  const methodNames = (dialog: HTMLElement): string[] =>
    within(within(dialog).getAllByLabelText('Payment method')[0]!)
      .getAllByRole('option')
      .map((o) => o.textContent ?? '')

  it('offers On account only for a customer allowed credit', async () => {
    const user = userEvent.setup()
    const walkIn = await billFor(user, null)
    expect(methodNames(walkIn)).toEqual(['Cash', 'UPI', 'Card'])
  })

  it('hides it for a customer who is not allowed credit', async () => {
    const user = userEvent.setup()
    const dialog = await billFor(user, 'Meena Stores')
    expect(methodNames(dialog)).not.toContain('On account')
  })

  it('splits a bill between cash and the customer’s account', async () => {
    const user = userEvent.setup()
    fakeBackend.on('sales:checkout', (input) => {
      throw new AppError('INTERNAL', 'stop here', input)
    })
    const dialog = await billFor(user, 'Ravi Kumar')
    expect(methodNames(dialog)).toContain('On account')

    await user.click(within(dialog).getByRole('button', { name: 'Add split payment' }))
    const [first, second] = within(dialog).getAllByLabelText('Amount')
    await user.clear(first!)
    await user.type(first!, '600')
    await user.clear(second!)
    await user.type(second!, '400')
    await user.selectOptions(within(dialog).getAllByLabelText('Payment method')[1]!, 'On account')
    expect(within(dialog).getByRole('note').textContent).toBe(
      '₹400.00 goes on Ravi Kumar’s account, to be paid later. No money is taken now.'
    )

    await user.click(within(dialog).getByRole('button', { name: 'Complete sale' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('sales:checkout')).toEqual([
        expect.objectContaining({
          customerId: 2,
          payments: [
            expect.objectContaining({ paymentMethodId: 1, amountMinor: 600_00 }),
            expect.objectContaining({
              paymentMethodId: 9,
              amountMinor: 400_00,
              tenderedMinor: null
            })
          ]
        })
      ])
    )
  })

  it('shows the balance and headroom on the bill, and warns over the limit (M17-08)', async () => {
    const user = userEvent.setup()
    fakeBackend.on('customers:get-credit-status', () => ({
      customerId: 2,
      allowCredit: true,
      limitMinor: 5_000_00,
      usesDefaultLimit: false,
      balanceMinor: 4_800_00,
      availableMinor: 200_00
    }))
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    const dialog = await billFor(user, 'Ravi Kumar')
    expect(screen.getByLabelText('Credit').textContent).toBe(
      'Owes ₹4,800.00 · ₹200.00 more allowed of ₹5,000.00'
    )

    await user.selectOptions(within(dialog).getByLabelText('Payment method'), 'On account')
    expect(await within(dialog).findByText(/over Ravi Kumar’s credit limit by/)).toBeTruthy()
    expect(dialog.textContent).toContain(
      'This is over Ravi Kumar’s credit limit by ₹800.00. A manager will be asked to approve.'
    )
  })

  it('is not offered without the permission to sell on credit', async () => {
    const user = userEvent.setup()
    const cashier = userWithRole('cashier')
    fakeBackend.authState = {
      status: 'signed-in',
      user: { ...cashier, permissions: cashier.permissions.filter((p) => p !== 'credit.sell') }
    }
    const dialog = await billFor(user, 'Ravi Kumar')
    expect(methodNames(dialog)).not.toContain('On account')
  })
})

describe('Customer account screen (M17-13)', () => {
  it('shows what is owed, unpaid invoices with their age, repayments and the statement', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('customers:get-credit-status', () => ({
      customerId: 2,
      allowCredit: true,
      limitMinor: 5_000_00,
      usesDefaultLimit: false,
      balanceMinor: 1_150_00,
      availableMinor: 3_850_00
    }))
    fakeBackend.on('customers:list-invoices', () => [
      {
        saleId: 11,
        invoiceNumber: 'INV000011',
        completedAt: Date.UTC(2026, 8, 1, 6, 30),
        chargedMinor: 1_000_00,
        returnedMinor: 0,
        paidMinor: 350_00,
        outstandingMinor: 650_00,
        paymentStatus: 'part_paid',
        overdue: true
      }
    ])
    fakeBackend.on('customers:list-repayments', () => ({
      total: 1,
      items: [
        {
          customerReceiptId: 4,
          receiptNumber: 'RCP000004',
          customerId: 2,
          customerName: 'Ravi Kumar',
          receivedAt: Date.UTC(2026, 9, 15, 6, 30),
          receivedOn: '2026-10-15',
          paymentMethodId: 2,
          methodName: 'UPI',
          methodKind: 'upi',
          amountMinor: 500_00,
          reference: 'UPI-1',
          note: null,
          recordedAt: Date.UTC(2026, 9, 15, 6, 30),
          recordedByName: 'Ravi Kumar',
          allocatedMinor: 350_00,
          reversed: false
        }
      ]
    }))
    fakeBackend.on('customers:get-statement', () => ({
      customerId: 2,
      customerName: 'Ravi Kumar',
      from: null,
      to: '2026-10-19',
      broughtForwardMinor: 0,
      entries: [
        {
          key: 'sales:11',
          kind: 'sale',
          of: 'sale',
          occurredAt: Date.UTC(2026, 8, 1, 6, 30),
          date: '2026-09-01',
          documentNumber: 'INV000011',
          saleId: 11,
          customerReceiptId: null,
          methodName: null,
          reference: null,
          note: null,
          reversed: false,
          amountMinor: 1_000_00,
          balanceMinor: 1_000_00
        },
        {
          key: 'customer_receipts:4',
          kind: 'repayment',
          of: 'repayment',
          occurredAt: Date.UTC(2026, 9, 15, 6, 30),
          date: '2026-10-15',
          documentNumber: 'RCP000004',
          saleId: null,
          customerReceiptId: 4,
          methodName: 'UPI',
          reference: 'UPI-1',
          note: null,
          reversed: false,
          amountMinor: -500_00,
          balanceMinor: 500_00
        }
      ],
      totals: { soldMinor: 1_000_00, refundedMinor: 0, repaidMinor: 500_00, otherMinor: 0 },
      closingBalanceMinor: 500_00
    }))
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    renderApp('/customers')

    await user.click(await screen.findByRole('button', { name: 'Account for Ravi Kumar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Account for Ravi Kumar' })
    const summary = await within(dialog).findByRole('region', { name: 'Account summary' })
    expect(summary.textContent).toBe('Owes₹1,150.00Credit limit₹5,000.00More allowed₹3,850.00')

    const invoices = await within(dialog).findByRole('table', { name: 'Unpaid invoices' })
    const invoiceRow = (await within(invoices).findByText('INV000011')).closest('tr')!
    expect(invoiceRow.textContent).toContain('Overdue')
    expect(invoiceRow.textContent).toMatch(/\d+ days/)
    expect(invoiceRow.textContent).toContain('₹650.00')

    const repayments = await within(dialog).findByRole('table', { name: 'Repayments' })
    expect((await within(repayments).findByText('RCP000004')).closest('tr')!.textContent).toContain(
      '₹150.00'
    )

    const statement = await within(dialog).findByRole('table', {
      name: 'Account statement for Ravi Kumar'
    })
    const rows = within(statement).getAllByRole('row').slice(1)
    expect(rows.map((r) => r.textContent)).toEqual([
      '1 Sept 2026Sale INV000011 on account ₹1,000.00₹1,000.00',
      '15 Oct 2026Repayment RCP000004 UPI UPI-1₹500.00₹500.00'
    ])
    expect((await axe.run(dialog)).violations).toEqual([])

    // A cashier can start a reversal; a manager approves it (M17-11).
    await user.click(
      within(repayments).getByRole('button', { name: 'Reverse repayment RCP000004' })
    )
    expect(await screen.findByRole('dialog', { name: 'Reverse repayment RCP000004?' })).toBeTruthy()
  })
})

describe('Customer dues and Collect payment (M17-14)', () => {
  const OWING = customer({
    customerId: 2,
    name: 'Ravi Kumar',
    allowCredit: true,
    creditLimitMinor: 5_000_00,
    balanceMinor: 1_150_00,
    overdueMinor: 650_00
  })
  const INVOICES = [
    {
      saleId: 11,
      invoiceNumber: 'INV000011',
      completedAt: Date.UTC(2026, 8, 1, 6, 30),
      chargedMinor: 1_000_00,
      returnedMinor: 0,
      paidMinor: 350_00,
      outstandingMinor: 650_00,
      paymentStatus: 'part_paid' as const,
      overdue: true
    },
    {
      saleId: 12,
      invoiceNumber: 'INV000012',
      completedAt: Date.UTC(2026, 9, 15, 6, 30),
      chargedMinor: 500_00,
      returnedMinor: 0,
      paidMinor: 0,
      outstandingMinor: 500_00,
      paymentStatus: 'unpaid' as const,
      overdue: false
    }
  ]

  it('shows what each customer owes and has overdue, and filters by it', async () => {
    const user = userEvent.setup()
    fakeBackend.on('customers:list', () => ({ items: [MEENA, OWING], total: 2 }))
    fakeBackend.on('credit:get-settings', () => ({ defaultLimitMinor: null, overdueDays: 30 }))
    renderApp('/customers')
    const table = await screen.findByRole('table', { name: 'Customers' })
    const row = (await within(table).findByText('Ravi Kumar')).closest('tr')!
    expect(row.textContent).toContain('₹1,150.00')
    expect(row.textContent).toContain('₹650.00')
    await user.selectOptions(screen.getByLabelText('Dues'), 'Has overdue invoices')
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:list').at(-1)).toMatchObject({ dues: 'overdue' })
    )
  })

  it('collects a repayment against the ticked invoices, oldest first', async () => {
    const user = userEvent.setup()
    fakeBackend.on('customers:list', () => ({ items: [OWING], total: 1 }))
    fakeBackend.on('credit:get-settings', () => ({ defaultLimitMinor: null, overdueDays: 30 }))
    fakeBackend.on('customers:list-invoices', () => INVOICES)
    fakeBackend.on('customers:record-repayment', (input) => ({
      receipt: {
        customerReceiptId: 5,
        receiptNumber: 'RCP000005',
        customerId: 2,
        customerName: 'Ravi Kumar',
        receivedAt: 0,
        receivedOn: input.receivedOn,
        paymentMethodId: input.paymentMethodId,
        methodName: 'UPI',
        methodKind: 'upi',
        amountMinor: input.amountMinor,
        reference: input.reference,
        note: input.note,
        recordedAt: 0,
        recordedByName: 'Ravi Kumar',
        allocatedMinor: 0,
        reversed: false,
        allocations: [],
        reversal: null
      },
      balanceMinor: 0
    }))
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    renderApp('/customers')

    await user.click(await screen.findByRole('button', { name: 'Collect payment from Ravi Kumar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Collect payment from Ravi Kumar' })
    await user.click(await within(dialog).findByLabelText(/INV000011/))
    await user.click(within(dialog).getByLabelText(/INV000012/))
    expect((within(dialog).getByLabelText(/Amount received/) as HTMLInputElement).value).toBe(
      '1150.00'
    )
    // "On account" is never offered: a repayment is real money.
    expect(
      within(within(dialog).getByLabelText(/Paid by/))
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['Cash', 'UPI', 'Card'])

    const amount = within(dialog).getByLabelText(/Amount received/)
    await user.clear(amount)
    await user.type(amount, '800')
    expect(within(dialog).getByRole('status').textContent).toBe('Pays ₹800.00 of invoices.')
    await user.selectOptions(within(dialog).getByLabelText(/Paid by/), 'UPI')
    await user.type(within(dialog).getByLabelText(/Reference/), 'UPI-91')
    expect((await axe.run(dialog)).violations).toEqual([])
    await user.click(within(dialog).getByRole('button', { name: 'Record repayment' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:record-repayment')).toEqual([
        {
          requestKey: expect.any(String),
          customerId: 2,
          amountMinor: 800_00,
          paymentMethodId: 2,
          receivedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
          reference: 'UPI-91',
          note: null,
          allocations: [
            { saleId: 11, amountMinor: 650_00 },
            { saleId: 12, amountMinor: 150_00 }
          ]
        }
      ])
    )
    expect(
      await screen.findByText('Repayment RCP000005 of ₹800.00 from Ravi Kumar was recorded.')
    ).toBeTruthy()
    // M17-15: the receipt prints straight after.
    await waitFor(() =>
      expect(fakeBackend.callsTo('customers:print-repayment-receipt')).toEqual([
        { customerReceiptId: 5 }
      ])
    )
  })

  it('is not offered without credit.collect', async () => {
    const cashier = userWithRole('cashier')
    fakeBackend.on('customers:list', () => ({ items: [OWING], total: 1 }))
    fakeBackend.authState = {
      status: 'signed-in',
      user: { ...cashier, permissions: cashier.permissions.filter((p) => p !== 'credit.collect') }
    }
    renderApp('/customers')
    await screen.findByRole('button', { name: 'Account for Ravi Kumar' })
    expect(screen.queryByRole('button', { name: /Collect payment/ })).toBeNull()
  })

  it('shows what a customer owes in the picker at the counter', async () => {
    const user = userEvent.setup()
    fakeBackend.on('customers:list', () => ({ items: [MEENA, OWING], total: 2 }))
    renderApp('/billing')
    await user.click(await screen.findByRole('button', { name: 'Add customer' }))
    const picker = await screen.findByRole('dialog', { name: 'Choose a customer' })
    expect(
      (await within(picker).findByRole('button', { name: /Ravi Kumar/ })).textContent
    ).toContain('owes ₹1,150.00')
    expect(within(picker).getByRole('button', { name: /Meena Stores/ }).textContent).not.toContain(
      'owes'
    )
  })
})

describe('Credit reminders report (M17-16)', () => {
  it('lists customers who have owed money for longer, and saves the list as CSV', async () => {
    const user = userEvent.setup()
    fakeBackend.on('credit:get-settings', () => ({ defaultLimitMinor: null, overdueDays: 30 }))
    fakeBackend.on('reports:credit-reminders', ({ olderThanDays }) => ({
      olderThanDays,
      asOf: '2026-10-19',
      items: [
        {
          customerId: 1,
          name: 'Meena Stores',
          phone: '9840012345',
          email: null,
          balanceMinor: 2_200_00,
          olderMinor: 1_500_00,
          lastRepaymentOn: '2026-10-19',
          lastSaleOnAccountOn: '2026-10-19'
        }
      ],
      totalOwedMinor: 2_200_00,
      totalOlderMinor: 1_500_00
    }))
    fakeBackend.on('reports:export', () => ({
      status: 'saved',
      fileName: 'credit-reminders_2026-10-19.csv',
      rows: 1
    }))
    renderApp('/reports?tab=reminders')

    const table = await screen.findByRole('table', { name: 'Customers to remind' })
    const row = (await within(table).findByText('Meena Stores')).closest('tr')!
    expect(row.textContent).toContain('9840012345')
    expect(row.textContent).toContain('₹1,500.00')
    expect(fakeBackend.callsTo('reports:credit-reminders')[0]).toEqual({ olderThanDays: 30 })

    const days = screen.getByLabelText(/Owed for more than/)
    await user.clear(days)
    await user.type(days, '60')
    await waitFor(() =>
      expect(fakeBackend.callsTo('reports:credit-reminders').at(-1)).toEqual({ olderThanDays: 60 })
    )
    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('reports:export')).toEqual([
        { report: 'credit-reminders', olderThanDays: 60 }
      ])
    )
  })
})

describe('Import customers from CSV (M17-17)', () => {
  const row = (overrides: object) => ({
    rowNumber: 2,
    valid: true,
    name: 'Meena Stores',
    phone: '9840012345',
    email: null,
    allowCredit: true,
    creditLimitMinor: 5_000_00,
    openingBalanceMinor: 1_250_00,
    openingBalanceDate: '2026-10-01',
    issues: [],
    ...overrides
  })

  it('checks the file first, and imports only when every row is ready', async () => {
    const user = userEvent.setup()
    serve()
    let ready = false
    fakeBackend.on('import:customers-preview', () => ({
      totalRows: 2,
      validRowCount: ready ? 2 : 1,
      errorRowCount: ready ? 0 : 1,
      openingBalanceTotalMinor: 1_250_00,
      rows: [
        row({}),
        row({
          rowNumber: 3,
          name: 'Ravi',
          phone: null,
          allowCredit: false,
          creditLimitMinor: null,
          openingBalanceMinor: null,
          openingBalanceDate: null,
          valid: ready,
          issues: ready
            ? []
            : [{ field: 'phone', message: 'Enter a phone number with 7 to 15 digits' }]
        })
      ]
    }))
    fakeBackend.on('import:customers-commit', () => ({
      importedCount: 2,
      withOpeningBalance: 1,
      allowedCredit: 1
    }))
    renderApp('/customers')

    await user.click(await screen.findByRole('button', { name: 'Import CSV' }))
    const dialog = await screen.findByRole('dialog', { name: 'Import customers' })
    await user.type(within(dialog).getByLabelText('Or paste the CSV'), 'name,phone')
    await user.click(within(dialog).getByRole('button', { name: 'Check the file' }))
    expect(await within(dialog).findByText(/1 of 2 rows need fixing/)).toBeTruthy()
    expect(within(dialog).getByText('Enter a phone number with 7 to 15 digits')).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Import customers' })).toHaveProperty(
      'disabled',
      true
    )

    ready = true
    await user.click(within(dialog).getByRole('button', { name: 'Check the file' }))
    expect(await within(dialog).findByText(/All 2 rows are ready/)).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Import customers' }))
    expect(await screen.findByText('2 customers were imported.')).toBeTruthy()
    expect(fakeBackend.callsTo('import:customers-commit')).toEqual([{ csvText: 'name,phone' }])
  })

  it('is offered only to someone who may import data and set credit', async () => {
    serve()
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('manager') }
    renderApp('/customers')
    await screen.findByRole('button', { name: 'Add customer' })
    expect(screen.queryByRole('button', { name: 'Import CSV' })).toBeNull()
  })
})
