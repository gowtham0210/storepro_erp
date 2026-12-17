import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import { AppError } from '@shared/ipc/errors'
import type {
  SupplierBill,
  SupplierCreditNote,
  SupplierCreditNoteDetail,
  SupplierListItem,
  SupplierReturnableLine
} from '@shared/ipc/contract'
import { fakeBackend, STORE, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const SUPPLIER: SupplierListItem = {
  supplierId: 1,
  name: 'Anand Wholesale',
  contactPerson: 'Anand',
  phone: null,
  email: null,
  address: null,
  taxRegistrationNumber: null,
  paymentTermsDays: 15,
  active: true,
  documentCount: 2,
  balanceMinor: 18_500_00,
  overdueMinor: 0
}

const SOAP_LINE: SupplierReturnableLine = {
  goodsReceiptItemId: 31,
  goodsReceiptId: 7,
  receiptNumber: 'GRN000007',
  supplierInvoiceNumber: 'INV-88',
  variantId: 11,
  name: 'Neem Soap',
  sku: 'SOAP-100',
  unitCode: 'pcs',
  allowsFraction: false,
  unitCostMinor: 3200,
  gstRateBp: null,
  receivedMilli: 10_000,
  returnedMilli: 0,
  creditedGoodsMinor: 0,
  creditedGstMinor: 0,
  billTotalMinor: 32_000,
  billCreditedMinor: 0,
  billIncludesGst: true,
  onHandMilli: 8_000,
  returnableMilli: 8_000,
  devices: null
}

const NOTE: SupplierCreditNote = {
  supplierCreditNoteId: 4,
  creditNoteNumber: 'PRT000004',
  kind: 'return',
  supplierId: 1,
  supplierName: 'Anand Wholesale',
  issuedOn: '2026-10-20',
  issuedAt: Date.UTC(2026, 9, 20, 5, 0),
  supplierReference: null,
  reason: 'Damaged goods',
  totalMinor: 9_600,
  allocatedMinor: 0,
  availableMinor: 9_600,
  reversed: false,
  recordedAt: Date.UTC(2026, 9, 20, 5, 0),
  recordedByName: 'Ravi Kumar'
}

const NOTE_DETAIL: SupplierCreditNoteDetail = {
  ...NOTE,
  lines: [
    {
      lineNumber: 1,
      description: 'Neem Soap',
      quantityMilli: 3_000,
      unitCode: 'pcs',
      unitCostMinor: 3200,
      receiptNumber: 'GRN000007',
      amountMinor: 9_600,
      gstMinor: 0,
      devices: []
    }
  ],
  allocations: [],
  reversal: null
}

const BILL: SupplierBill = {
  goodsReceiptId: 7,
  receiptNumber: 'GRN000007',
  supplierInvoiceNumber: 'INV-88',
  supplierInvoiceDate: '2026-10-10',
  postedAt: Date.UTC(2026, 9, 10, 5, 0),
  dueDate: '2026-10-25',
  overdue: false,
  goodsMinor: 32_000,
  gstMinor: 0,
  roundOffMinor: 0,
  totalMinor: 32_000,
  gstNotIncluded: false,
  paidMinor: 0,
  outstandingMinor: 32_000,
  paymentStatus: 'unpaid'
}

function serve(): void {
  fakeBackend.on('suppliers:list', () => ({ items: [SUPPLIER], total: 1 }))
  fakeBackend.on('suppliers:list-credit-notes', () => ({ items: [NOTE], total: 1 }))
  fakeBackend.on('suppliers:get-credit-note', () => NOTE_DETAIL)
  fakeBackend.on('suppliers:list-returnable', () => [SOAP_LINE])
  fakeBackend.on('suppliers:list-bills', () => [BILL])
}

async function openReturns(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  renderApp('/suppliers')
  await user.click(
    await screen.findByRole('button', { name: 'Returns and credit notes for Anand Wholesale' })
  )
  return screen.findByRole('dialog', { name: 'Returns and credit notes: Anand Wholesale' })
}

describe('Supplier returns and credit notes (M15-13, M15-14)', () => {
  it('lists the returns and credit notes with what is left to use', async () => {
    const user = userEvent.setup()
    serve()
    const dialog = await openReturns(user)
    expect(await within(dialog).findByText('PRT000004')).toBeTruthy()
    expect(within(dialog).getByText('Goods sent back')).toBeTruthy()
    expect(within(dialog).getByText('Credit to use')).toBeTruthy()
  })

  it('shows an empty message when there are none', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:list-credit-notes', () => ({ items: [], total: 0 }))
    const dialog = await openReturns(user)
    expect(await within(dialog).findByText('No returns or credit notes yet')).toBeTruthy()
  })

  it('sends goods back: picks the quantity and records the return', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:record-return', () => ({
      creditNote: NOTE_DETAIL,
      balanceMinor: 17_540_00
    }))
    const dialog = await openReturns(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send goods back' }))
    const form = await screen.findByRole('dialog', { name: 'Send goods back to Anand Wholesale' })

    const quantity = await within(form).findByLabelText(
      'Quantity of Neem Soap to send back from GRN000007'
    )
    await user.type(quantity, '3')
    expect(await within(form).findByText(/Lowers what you owe Anand Wholesale by/)).toBeTruthy()
    await user.click(within(form).getByRole('button', { name: 'Record return' }))

    await waitFor(() => expect(fakeBackend.callsTo('suppliers:record-return')).toHaveLength(1))
    const [sent] = fakeBackend.callsTo('suppliers:record-return') as {
      supplierId: number
      reason: string
      settleAgainstBills: boolean
      items: { goodsReceiptItemId: number; quantityMilli: number }[]
    }[]
    expect(sent?.supplierId).toBe(1)
    expect(sent?.reason).toBe('Damaged goods')
    expect(sent?.settleAgainstBills).toBe(true)
    expect(sent?.items).toEqual([{ goodsReceiptItemId: 31, quantityMilli: 3_000 }])
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Send goods back to Anand Wholesale' })
      ).toBeNull()
    )
  })

  it('picks the devices that go back for an item with serial numbers (M15-21)', async () => {
    const user = userEvent.setup()
    serve()
    const PHONE_LINE: SupplierReturnableLine = {
      ...SOAP_LINE,
      goodsReceiptItemId: 41,
      name: 'Redmi 13',
      sku: 'RM13',
      unitCostMinor: 9_000_00,
      gstRateBp: null,
      receivedMilli: 3_000,
      returnedMilli: 0,
      creditedGoodsMinor: 0,
      creditedGstMinor: 0,
      billTotalMinor: 27_000_00,
      billCreditedMinor: 0,
      billIncludesGst: true,
      onHandMilli: 2_000,
      returnableMilli: 3_000,
      devices: [
        {
          serialUnitId: 1,
          serialPrimary: '356938035643809',
          serialSecondary: null,
          status: 'IN_STOCK'
        },
        {
          serialUnitId: 2,
          serialPrimary: '356938035643817',
          serialSecondary: null,
          status: 'IN_STOCK'
        },
        {
          serialUnitId: 3,
          serialPrimary: '356938035643825',
          serialSecondary: null,
          status: 'FAULTY'
        }
      ]
    }
    fakeBackend.on('suppliers:list-returnable', () => [PHONE_LINE])
    fakeBackend.on('suppliers:record-return', () => ({
      creditNote: NOTE_DETAIL,
      balanceMinor: 17_540_00
    }))
    const dialog = await openReturns(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send goods back' }))
    const form = await screen.findByRole('dialog', { name: 'Send goods back to Anand Wholesale' })
    await within(form).findByText('Redmi 13')
    expect(within(form).queryByLabelText(/Quantity of Redmi 13/)).toBeNull()
    expect(within(form).getByText('Faulty')).toBeTruthy()

    await user.click(within(form).getByRole('checkbox', { name: /356938035643809/ }))
    await user.click(within(form).getByRole('checkbox', { name: /356938035643825/ }))
    await user.click(within(form).getByRole('button', { name: 'Record return' }))

    await waitFor(() => expect(fakeBackend.callsTo('suppliers:record-return')).toHaveLength(1))
    const [sent] = fakeBackend.callsTo('suppliers:record-return') as {
      items: { goodsReceiptItemId: number; quantityMilli: number; serialUnitIds?: number[] }[]
    }[]
    expect(sent?.items).toEqual([
      { goodsReceiptItemId: 41, quantityMilli: 2_000, serialUnitIds: [1, 3] }
    ])
  })

  it('shows the devices on a return that has them (M15-21)', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:get-credit-note', () => ({
      ...NOTE_DETAIL,
      lines: [
        {
          ...NOTE_DETAIL.lines[0]!,
          devices: [
            { serialPrimary: '356938035643809', serialSecondary: null, faulty: false },
            { serialPrimary: '356938035643825', serialSecondary: null, faulty: true }
          ]
        }
      ]
    }))
    const dialog = await openReturns(user)
    await user.click(await within(dialog).findByRole('button', { name: 'Details of PRT000004' }))
    expect(await screen.findByText('356938035643809')).toBeTruthy()
    expect(screen.getByText(/faulty, stock was not lowered/)).toBeTruthy()
  })

  it('does not accept more than can go back, or an empty form', async () => {
    const user = userEvent.setup()
    serve()
    const dialog = await openReturns(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send goods back' }))
    const form = await screen.findByRole('dialog', { name: 'Send goods back to Anand Wholesale' })

    await user.click(await within(form).findByRole('button', { name: 'Record return' }))
    expect(
      await within(form).findByText('Enter how many of each item are going back.')
    ).toBeTruthy()

    const quantity = within(form).getByLabelText(
      'Quantity of Neem Soap to send back from GRN000007'
    )
    await user.type(quantity, '9')
    await user.click(within(form).getByRole('button', { name: 'Record return' }))
    expect(await within(form).findByText('Only 8 pcs can go back')).toBeTruthy()
    expect(fakeBackend.callsTo('suppliers:record-return')).toHaveLength(0)
  })

  it('needs a note when the reason is Other', async () => {
    const user = userEvent.setup()
    serve()
    const dialog = await openReturns(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send goods back' }))
    const form = await screen.findByRole('dialog', { name: 'Send goods back to Anand Wholesale' })

    await user.selectOptions(within(form).getByLabelText(/Why are they going back/), 'Other')
    await user.type(
      await within(form).findByLabelText('Quantity of Neem Soap to send back from GRN000007'),
      '1'
    )
    await user.click(within(form).getByRole('button', { name: 'Record return' }))
    expect(await within(form).findByText('Say why the goods are going back')).toBeTruthy()
    expect(fakeBackend.callsTo('suppliers:record-return')).toHaveLength(0)
  })

  it('says so when nothing can go back', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:list-returnable', () => [])
    const dialog = await openReturns(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send goods back' }))
    const form = await screen.findByRole('dialog', { name: 'Send goods back to Anand Wholesale' })
    expect(await within(form).findByText(/Nothing can go back/)).toBeTruthy()
  })

  it('records a credit note with no goods', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:record-credit-note', () => ({
      creditNote: { ...NOTE_DETAIL, kind: 'credit_note', creditNoteNumber: 'SCN000005' },
      balanceMinor: 18_000_00
    }))
    const dialog = await openReturns(user)
    await user.click(within(dialog).getByRole('button', { name: 'Add credit note' }))
    const form = await screen.findByRole('dialog', { name: 'Credit note from Anand Wholesale' })

    // Everything is required.
    await user.click(within(form).getByRole('button', { name: 'Record credit note' }))
    expect(await within(form).findByText('Enter the reason for the credit')).toBeTruthy()
    expect(within(form).getByText('Enter a description')).toBeTruthy()
    expect(within(form).getByText('Enter an amount above zero')).toBeTruthy()
    expect(fakeBackend.callsTo('suppliers:record-credit-note')).toHaveLength(0)

    await user.type(within(form).getByLabelText(/^Reason/), 'Rate difference')
    await user.type(within(form).getByLabelText('Description 1'), 'Soap rate was lower')
    await user.type(within(form).getByLabelText('Amount 1'), '500')
    await user.click(within(form).getByRole('button', { name: 'Record credit note' }))

    await waitFor(() => expect(fakeBackend.callsTo('suppliers:record-credit-note')).toHaveLength(1))
    const [sent] = fakeBackend.callsTo('suppliers:record-credit-note') as {
      reason: string
      lines: { description: string; amountMinor: number }[]
    }[]
    expect(sent?.reason).toBe('Rate difference')
    expect(sent?.lines).toEqual([{ description: 'Soap rate was lower', amountMinor: 50_000 }])
  })

  it('opens a note to show its lines and sets the credit against a bill', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:set-credit-note-allocations', (input) => ({
      ...NOTE_DETAIL,
      allocatedMinor: 9_600,
      availableMinor: 0,
      allocations: input.allocations.map((a) => ({
        ...a,
        receiptNumber: 'GRN000007',
        supplierInvoiceNumber: 'INV-88'
      }))
    }))
    const dialog = await openReturns(user)
    await user.click(await within(dialog).findByRole('button', { name: 'Details of PRT000004' }))
    const detail = await screen.findByRole('dialog', { name: /PRT000004/ })
    expect(await within(detail).findByText(/3 pcs/)).toBeTruthy()
    expect(within(detail).getByText(/from GRN000007/)).toBeTruthy()

    await user.click(within(detail).getByRole('button', { name: 'Use against bills' }))
    const use = await screen.findByRole('dialog', { name: 'Use PRT000004 against bills' })
    const amount = await within(use).findByLabelText('Amount for GRN000007')

    // More than the note is refused here, before anything is sent.
    await user.type(amount, '200')
    await user.click(within(use).getByRole('button', { name: 'Save' }))
    expect(await within(use).findByText(/more than the credit note/)).toBeTruthy()
    expect(fakeBackend.callsTo('suppliers:set-credit-note-allocations')).toHaveLength(0)

    await user.clear(amount)
    await user.type(amount, '96')
    await user.click(within(use).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:set-credit-note-allocations')).toEqual([
        {
          supplierCreditNoteId: 4,
          allocations: [{ goodsReceiptId: 7, amountMinor: 9_600 }]
        }
      ])
    )
  })

  it('reverses a note with a reason', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:reverse-credit-note', () => ({
      creditNote: { ...NOTE_DETAIL, reversed: true, availableMinor: 0 },
      balanceMinor: 18_500_00
    }))
    const dialog = await openReturns(user)
    await user.click(await within(dialog).findByRole('button', { name: 'Details of PRT000004' }))
    const detail = await screen.findByRole('dialog', { name: /PRT000004/ })
    await user.click(await within(detail).findByRole('button', { name: 'Reverse' }))
    const confirm = await screen.findByRole('dialog', { name: 'Reverse PRT000004?' })
    expect(within(confirm).getByText(/goods come back into your stock/)).toBeTruthy()

    await user.click(within(confirm).getByRole('button', { name: 'Reverse' }))
    expect(await within(confirm).findByText('Enter a reason')).toBeTruthy()
    expect(fakeBackend.callsTo('suppliers:reverse-credit-note')).toHaveLength(0)

    await user.type(within(confirm).getByLabelText(/Reason/), 'Supplier refused the goods')
    await user.click(within(confirm).getByRole('button', { name: 'Reverse' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('suppliers:reverse-credit-note')).toEqual([
        { supplierCreditNoteId: 4, reason: 'Supplier refused the goods' }
      ])
    )
  })

  it('shows the error when a return is refused', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:record-return', () => {
      throw new AppError('CONFLICT', 'Stock changed. Check the quantities and try again.')
    })
    const dialog = await openReturns(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send goods back' }))
    const form = await screen.findByRole('dialog', { name: 'Send goods back to Anand Wholesale' })
    await user.type(
      await within(form).findByLabelText('Quantity of Neem Soap to send back from GRN000007'),
      '2'
    )
    await user.click(within(form).getByRole('button', { name: 'Record return' }))
    expect(await within(form).findByText(/Stock changed/)).toBeTruthy()
    // The form stays open so nothing typed is lost.
    expect(screen.getByRole('dialog', { name: 'Send goods back to Anand Wholesale' })).toBeTruthy()
  })

  it('offers no way to record anything without the return permission', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.authState = {
      status: 'signed-in',
      user: userWithRole('inventory_operator', { permissions: ['supplier.view'] })
    }
    const dialog = await openReturns(user)
    expect(await within(dialog).findByText('PRT000004')).toBeTruthy()
    expect(within(dialog).queryByRole('button', { name: 'Send goods back' })).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Add credit note' })).toBeNull()
  })

  it('has no axe violations in the list, the forms and the detail', async () => {
    const user = userEvent.setup()
    serve()
    const violations = async (): Promise<string[]> => {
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

    const dialog = await openReturns(user)
    await within(dialog).findByText('PRT000004')
    expect(await violations()).toEqual([])

    await user.click(within(dialog).getByRole('button', { name: 'Send goods back' }))
    const form = await screen.findByRole('dialog', { name: 'Send goods back to Anand Wholesale' })
    await within(form).findByLabelText('Quantity of Neem Soap to send back from GRN000007')
    expect(await violations()).toEqual([])
    await user.click(within(form).getByRole('button', { name: 'Cancel' }))

    await user.click(within(dialog).getByRole('button', { name: 'Add credit note' }))
    const note = await screen.findByRole('dialog', { name: 'Credit note from Anand Wholesale' })
    await within(note).findByLabelText('Description 1')
    expect(await violations()).toEqual([])
    await user.click(within(note).getByRole('button', { name: 'Cancel' }))

    await user.click(within(dialog).getByRole('button', { name: 'Details of PRT000004' }))
    const detail = await screen.findByRole('dialog', { name: /PRT000004/ })
    await within(detail).findByText(/3 pcs/)
    expect(await violations()).toEqual([])
  })

  it('shows GST and round-off in the return preview and hides preview on invalid quantities', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:list-returnable', () => [
      {
        ...SOAP_LINE,
        unitCostMinor: 10_000,
        gstRateBp: 1800,
        receivedMilli: 1_000,
        onHandMilli: 1_000,
        returnableMilli: 1_000,
        billTotalMinor: 11_840,
        billIncludesGst: true
      }
    ])

    const dialog = await openReturns(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send goods back' }))
    const form = await screen.findByRole('dialog', { name: 'Send goods back to Anand Wholesale' })

    expect(
      await within(form).findByText(
        'What you owe goes down by the goods and their GST. For your GST return, ask your accountant how to report this.'
      )
    ).toBeTruthy()

    const quantity = within(form).getByLabelText(
      'Quantity of Neem Soap to send back from GRN000007'
    )
    await user.type(quantity, '1')
    expect(within(form).getAllByText('₹118.40')).toHaveLength(2)
    expect(within(form).getByText('includes GST ₹18.00')).toBeTruthy()
    expect(within(form).getByText('(includes GST ₹18.00)')).toBeTruthy()

    // Invalid quantities (above returnable, or a fraction on whole units) show no preview and do not throw.
    await user.clear(quantity)
    await user.type(quantity, '2')
    expect(within(form).queryByText(/includes GST/)).toBeNull()
    expect(within(form).queryByText(/Lowers what you owe/)).toBeNull()

    await user.clear(quantity)
    await user.type(quantity, '0.5')
    expect(within(form).queryByText(/includes GST/)).toBeNull()
    expect(within(form).queryByText(/Lowers what you owe/)).toBeNull()
  })

  it('marks an older bill with a GST rate as not including GST', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:list-returnable', () => [
      {
        ...SOAP_LINE,
        unitCostMinor: 10_000,
        gstRateBp: 1800,
        receivedMilli: 1_000,
        onHandMilli: 1_000,
        returnableMilli: 1_000,
        billTotalMinor: 10_000,
        billIncludesGst: false
      }
    ])

    const dialog = await openReturns(user)
    await user.click(within(dialog).getByRole('button', { name: 'Send goods back' }))
    const form = await screen.findByRole('dialog', { name: 'Send goods back to Anand Wholesale' })

    expect(await within(form).findByText('GST not included in this bill')).toBeTruthy()
    await user.type(
      within(form).getByLabelText('Quantity of Neem Soap to send back from GRN000007'),
      '1'
    )
    // The cost of one, the line and the total.
    expect(within(form).getAllByText('₹100.00')).toHaveLength(3)
    expect(within(form).queryByText(/includes GST/)).toBeNull()
  })

  it('shows the credit-note GST note for GST stores', async () => {
    const user = userEvent.setup()
    serve()
    const dialog = await openReturns(user)
    await user.click(within(dialog).getByRole('button', { name: 'Add credit note' }))
    const gstNoteForm = await screen.findByRole('dialog', {
      name: 'Credit note from Anand Wholesale'
    })
    expect(
      within(gstNoteForm).getByText(
        'Enter the whole amount, GST included. For your GST return, ask your accountant how to report this.'
      )
    ).toBeTruthy()
  })

  it('hides all GST text for stores that do not charge GST', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('store:get-profile', () => ({ ...STORE, taxRegistrationNumber: null }))
    fakeBackend.on('suppliers:list-returnable', () => [
      {
        ...SOAP_LINE,
        gstRateBp: 1800,
        billIncludesGst: false
      }
    ])
    const dialog = await openReturns(user)

    await user.click(within(dialog).getByRole('button', { name: 'Send goods back' }))
    const returnForm = await screen.findByRole('dialog', {
      name: 'Send goods back to Anand Wholesale'
    })
    await within(returnForm).findByLabelText('Quantity of Neem Soap to send back from GRN000007')
    expect(within(returnForm).queryByText(/GST/)).toBeNull()
    await user.click(within(returnForm).getByRole('button', { name: 'Cancel' }))

    await user.click(within(dialog).getByRole('button', { name: 'Add credit note' }))
    const noteForm = await screen.findByRole('dialog', {
      name: 'Credit note from Anand Wholesale'
    })
    expect(within(noteForm).queryByText(/GST/)).toBeNull()
  })

  it('shows a line’s GST in the returns window only when it is not 0', async () => {
    const user = userEvent.setup()
    serve()
    fakeBackend.on('suppliers:get-credit-note', () => ({
      ...NOTE_DETAIL,
      totalMinor: 15_000,
      availableMinor: 15_000,
      lines: [
        {
          lineNumber: 1,
          description: 'Neem Soap',
          quantityMilli: 1_000,
          unitCode: 'pcs',
          unitCostMinor: 10_000,
          receiptNumber: 'GRN000007',
          amountMinor: 11_800,
          gstMinor: 1_800,
          devices: []
        },
        {
          lineNumber: 2,
          description: 'Plain Item',
          quantityMilli: 1_000,
          unitCode: 'pcs',
          unitCostMinor: 3_200,
          receiptNumber: 'GRN000007',
          amountMinor: 3_200,
          gstMinor: 0,
          devices: []
        }
      ]
    }))

    const dialog = await openReturns(user)
    await user.click(await within(dialog).findByRole('button', { name: 'Details of PRT000004' }))
    const detail = await screen.findByRole('dialog', { name: /PRT000004/ })
    expect(await within(detail).findByText('includes GST ₹18.00')).toBeTruthy()
    expect(within(detail).getAllByText(/includes GST/)).toHaveLength(1)
  })
})
