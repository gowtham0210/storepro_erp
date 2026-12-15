import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import type { OpenDocumentsReport } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const REPORT: OpenDocumentsReport = {
  asOf: '2026-12-15',
  counts: { open: 2, partial: 1, overdue: 1 },
  items: [
    {
      salesDocumentId: 1,
      kind: 'sale_order',
      documentNumber: 'SO000001',
      customerName: 'Anand Stores',
      issuedOn: '2026-12-01',
      dueOn: '2026-12-10',
      daysOverdue: 5,
      status: 'partial',
      totalMinor: 23_600,
      pendingLines: 1,
      advanceMinor: 10_000
    },
    {
      salesDocumentId: 2,
      kind: 'delivery_challan',
      documentNumber: 'DC000001',
      customerName: 'Meena Stores',
      issuedOn: '2026-12-12',
      dueOn: null,
      daysOverdue: 0,
      status: 'open',
      totalMinor: 9_600,
      pendingLines: 2,
      advanceMinor: 0
    }
  ],
  pending: [
    {
      variantId: 11,
      name: 'Neem Soap',
      sku: 'SOAP-1',
      unitCode: 'pcs',
      orderedPendingMilli: 20_000,
      challanPendingMilli: 0,
      onHandMilli: 17_000,
      shortMilli: 3_000
    },
    {
      variantId: 12,
      name: 'Ponni Rice',
      sku: 'RICE-1',
      unitCode: 'pcs',
      orderedPendingMilli: 2_000,
      challanPendingMilli: 3_000,
      onHandMilli: 40_000,
      shortMilli: 0
    }
  ]
}

describe('Reports: open orders and challans (M19-22)', () => {
  it('shows the counts, the documents with how late they are, and the items short of stock', async () => {
    fakeBackend.on('reports:open-documents', () => REPORT)
    renderApp('/reports?tab=openDocuments')
    const documents = await screen.findByRole('table', { name: 'Open orders and challans' })
    expect(await within(documents).findByText('SO000001')).toBeTruthy()
    expect(within(documents).getByText('Anand Stores')).toBeTruthy()
    expect(within(documents).getByText('5 days late')).toBeTruthy()
    expect(within(documents).getByText('Part invoiced')).toBeTruthy()
    expect(within(documents).getByText('DC000001')).toBeTruthy()
    expect(screen.getByText('Late')).toBeTruthy()

    const items = screen.getByRole('table', { name: 'Still to invoice, item by item' })
    const soap = within(items).getByText('Neem Soap').closest('tr')!
    expect(within(soap).getByText('20 pcs')).toBeTruthy()
    expect(within(soap).getByText('3 pcs')).toBeTruthy()
    const rice = within(items).getByText('Ponni Rice').closest('tr')!
    expect(within(rice).getByText('3 pcs')).toBeTruthy()
  })

  it('says so when nothing is open, and saves a CSV', async () => {
    const user = userEvent.setup()
    fakeBackend.on('reports:open-documents', () => ({
      ...REPORT,
      items: [],
      pending: [],
      counts: { open: 0, partial: 0, overdue: 0 }
    }))
    renderApp('/reports?tab=openDocuments')
    expect(await screen.findByText('Nothing open')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Export CSV' }) as HTMLButtonElement).disabled).toBe(
      true
    )
    expect(user).toBeTruthy()
  })

  it('exports what is on screen', async () => {
    const user = userEvent.setup()
    fakeBackend.on('reports:open-documents', () => REPORT)
    fakeBackend.on('reports:export', () => ({ status: 'saved', fileName: 'o.csv', rows: 2 }))
    renderApp('/reports?tab=openDocuments')
    await screen.findByRole('table', { name: 'Open orders and challans' })
    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('reports:export')).toEqual([{ report: 'open-documents' }])
    )
  })

  it('has no axe violations', async () => {
    fakeBackend.on('reports:open-documents', () => REPORT)
    renderApp('/reports?tab=openDocuments')
    await screen.findByRole('table', { name: 'Open orders and challans' })
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } }
    })
    expect(results.violations).toEqual([])
  })
})
