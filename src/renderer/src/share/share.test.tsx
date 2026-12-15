import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import type { CustomerListItem, SalesDocumentSummary, SharePreview } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { DEFAULT_TEMPLATES } from '@shared/messageTemplates'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const ROW: SalesDocumentSummary = {
  salesDocumentId: 1,
  advanceMinor: 0,
  kind: 'estimate',
  documentNumber: 'EST000001',
  status: 'open',
  customerId: 5,
  customerName: 'Anand Stores',
  issuedAt: Date.UTC(2026, 11, 10, 6, 0),
  dueOn: null,
  grandTotalMinor: 11_800,
  createdByName: 'Ravi Kumar'
}

const PREVIEW: SharePreview = {
  type: 'estimate',
  text: 'Hello Anand Stores, here is our quotation EST000001 for ₹118.00.',
  subject: 'Quotation EST000001 from Sri Stores',
  phone: '+919840012345',
  email: 'anand@example.com',
  pdfName: 'Quotation EST000001'
}

const a4 = (enabled: boolean) =>
  fakeBackend.on('printers:get-invoice-config', () => ({
    enabled,
    printerName: enabled ? 'HP LaserJet' : null,
    paperSize: 'A4' as const,
    onlyPrinter: false,
    autoPrintAfterCheckout: 'none' as const,
    copies: 1
  }))

async function openShare(): Promise<HTMLElement> {
  const user = userEvent.setup()
  fakeBackend.on('documents:list', () => ({ items: [ROW], total: 1 }))
  fakeBackend.on('share:compose', () => PREVIEW)
  renderApp('/quotations')
  await user.click(await screen.findByRole('button', { name: 'Actions for EST000001' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Send to customer' }))
  return screen.findByRole('dialog', { name: 'Send Quotation EST000001' })
}

describe('Sending a document to a customer (M33-01, M33-02)', () => {
  it('shows the message and the customer’s number and address, and opens WhatsApp with them', async () => {
    const user = userEvent.setup()
    a4(false)
    fakeBackend.on('share:open', () => undefined)
    const dialog = await openShare()
    const message = (await within(dialog).findByLabelText('Message')) as HTMLTextAreaElement
    expect(message.value).toBe(PREVIEW.text)
    expect((within(dialog).getByLabelText('WhatsApp number') as HTMLInputElement).value).toBe(
      '+919840012345'
    )
    expect((within(dialog).getByLabelText('Email address') as HTMLInputElement).value).toBe(
      'anand@example.com'
    )
    await user.type(message, ' Thank you!')
    await user.click(within(dialog).getByRole('button', { name: 'Open WhatsApp' }))
    await waitFor(() => expect(fakeBackend.callsTo('share:open')).toHaveLength(1))
    expect(fakeBackend.callsTo('share:open')[0]).toEqual({
      via: 'whatsapp',
      phone: '+919840012345',
      email: 'anand@example.com',
      subject: 'Quotation EST000001 from Sri Stores',
      text: `${PREVIEW.text} Thank you!`,
      label: 'Quotation EST000001'
    })
  })

  it('opens the mail program with the address that was typed over', async () => {
    const user = userEvent.setup()
    a4(false)
    fakeBackend.on('share:open', () => undefined)
    const dialog = await openShare()
    const address = await within(dialog).findByLabelText('Email address')
    await user.clear(address)
    await user.type(address, 'accounts@anand.example')
    await user.click(within(dialog).getByRole('button', { name: 'Open email' }))
    await waitFor(() => expect(fakeBackend.callsTo('share:open')).toHaveLength(1))
    expect(fakeBackend.callsTo('share:open')[0]).toMatchObject({
      via: 'email',
      email: 'accounts@anand.example'
    })
  })

  it('disables a button when there is no number or address, and says what the main program refused', async () => {
    const user = userEvent.setup()
    a4(false)
    fakeBackend.on('share:compose', () => ({ ...PREVIEW, phone: null }))
    fakeBackend.on('share:open', () => {
      throw new AppError('VALIDATION_FAILED', 'Check the phone number.', [
        { path: 'phone', message: 'Check the phone number.' }
      ])
    })
    fakeBackend.on('documents:list', () => ({ items: [ROW], total: 1 }))
    renderApp('/quotations')
    await user.click(await screen.findByRole('button', { name: 'Actions for EST000001' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Send to customer' }))
    const dialog = await screen.findByRole('dialog', { name: 'Send Quotation EST000001' })
    const whatsapp = await within(dialog).findByRole('button', { name: 'Open WhatsApp' })
    expect((whatsapp as HTMLButtonElement).disabled).toBe(true)
    await user.type(within(dialog).getByLabelText('WhatsApp number'), '123')
    await user.click(whatsapp)
    expect(await within(dialog).findByText('Check the phone number.')).toBeTruthy()
  })

  it('saves the PDF first when A4 is on, and says how to turn it on when it is not', async () => {
    const user = userEvent.setup()
    a4(true)
    fakeBackend.on('documents:print-a4', () => ({
      printed: true,
      printerName: 'Save as PDF',
      paperSize: 'A4' as const
    }))
    const dialog = await openShare()
    await user.click(await within(dialog).findByRole('button', { name: '1. Save the PDF' }))
    await waitFor(() => expect(fakeBackend.callsTo('documents:print-a4')).toHaveLength(1))
    expect(fakeBackend.callsTo('documents:print-a4')[0]).toEqual({ salesDocumentId: 1, pdf: true })
    expect(await within(dialog).findByRole('button', { name: 'Save the PDF again' })).toBeTruthy()
  })

  it('tells a store with A4 off how to save a PDF, and still lets the message go', async () => {
    a4(false)
    const dialog = await openShare()
    expect(await within(dialog).findByText(/Switch on A4 invoices in Settings/)).toBeTruthy()
    const save = within(dialog).getByRole('button', { name: '1. Save the PDF' })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    expect(
      (within(dialog).getByRole('button', { name: 'Open WhatsApp' }) as HTMLButtonElement).disabled
    ).toBe(false)
  })

  it('has no axe violations', async () => {
    a4(true)
    const dialog = await openShare()
    await within(dialog).findByLabelText('Message')
    expect(
      (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations
    ).toEqual([])
  })
})

describe('A payment reminder from the customers list', () => {
  const customer = (id: number, name: string, balanceMinor: number): CustomerListItem => ({
    customerId: id,
    name,
    phone: '+919840012345',
    email: null,
    address: null,
    taxRegistrationNumber: null,
    active: true,
    allowCredit: true,
    creditLimitMinor: null,
    saleCount: 1,
    lastPurchaseAt: null,
    priceListId: null,
    priceListName: null,
    balanceMinor,
    overdueMinor: 0
  })

  it('is offered only for a customer who owes money, and opens with the reminder', async () => {
    const user = userEvent.setup()
    fakeBackend.on('customers:list', () => ({
      items: [customer(1, 'Meena Sundar', 250_000), customer(2, 'Arjun Rao', 0)],
      total: 2
    }))
    fakeBackend.on('share:compose', () => ({
      type: 'payment_reminder' as const,
      text: 'Hello Meena Sundar, a gentle reminder: ₹2,500.00 is due.',
      subject: 'Payment reminder from Sri Stores',
      phone: '+919840012345',
      email: null,
      pdfName: null
    }))
    renderApp('/customers')
    await screen.findByText('Meena Sundar')
    expect(
      screen.queryByRole('button', { name: 'Send a payment reminder to Arjun Rao' })
    ).toBeNull()
    await user.click(
      screen.getByRole('button', { name: 'Send a payment reminder to Meena Sundar' })
    )
    const dialog = await screen.findByRole('dialog', { name: 'Send Payment reminder' })
    expect(
      ((await within(dialog).findByLabelText('Message')) as HTMLTextAreaElement).value
    ).toContain('₹2,500.00 is due')
    // A reminder has no page, so there is nothing to save as a PDF.
    expect(within(dialog).queryByRole('button', { name: '1. Save the PDF' })).toBeNull()
    expect(fakeBackend.callsTo('share:compose')[0]).toEqual({ kind: 'reminder', customerId: 1 })
  })
})

describe('The messages in Settings (M33-03)', () => {
  it('shows each message, saves a change, and shows a word that is not known', async () => {
    const user = userEvent.setup()
    fakeBackend.on('share:get-templates', () => ({ ...DEFAULT_TEMPLATES }))
    fakeBackend.on('share:set-templates', () => {
      throw new AppError(
        'VALIDATION_FAILED',
        'These words in curly brackets are not known: {nobody}',
        [{ path: 'invoice', message: 'These words in curly brackets are not known: {nobody}' }]
      )
    })
    renderApp('/settings')
    const invoice = (await screen.findByLabelText('Invoice', {
      selector: 'textarea'
    })) as HTMLTextAreaElement
    expect(invoice.value).toBe(DEFAULT_TEMPLATES.invoice)
    const save = screen.getByRole('button', { name: 'Save messages' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await user.clear(invoice)
    await user.type(invoice, 'Hi {{nobody}')
    await user.click(save)
    expect(await screen.findByText(/are not known: \{nobody\}/)).toBeTruthy()
    await waitFor(() => expect(fakeBackend.callsTo('share:set-templates')).toHaveLength(1))
  })
})
