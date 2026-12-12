import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { GstSummary } from '@shared/ipc/contract'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const none = { taxableMinor: 0, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, cessMinor: 0 }

const SUMMARY: GstSummary = {
  from: '2026-10-19',
  to: '2026-10-19',
  storeName: 'Sharma General Stores',
  storeGstin: '27AAPFU0939F1ZV',
  storeState: '27-Maharashtra',
  invoiceCount: 3,
  b2bInvoiceCount: 1,
  creditNoteCount: 1,
  voidedCount: 1,
  sales: { ...none, taxableMinor: 100_000, cgstMinor: 2_500, sgstMinor: 2_500 },
  creditNotes: { ...none, taxableMinor: 10_000, cgstMinor: 250, sgstMinor: 250 },
  net: { ...none, taxableMinor: 90_000, cgstMinor: 2_250, sgstMinor: 2_250 },
  purchases: {
    receiptCount: 2,
    itc: { ...none, taxableMinor: 50_000, cgstMinor: 1_250, sgstMinor: 1_250 },
    unregisteredTaxableMinor: 10_000,
    rateMissingLines: 1
  },
  byRate: [{ rateBp: 500, taxableMinor: 90_000, taxMinor: 4_500 }],
  notes: ['Every sale is treated as supplied inside the store’s own state.']
}

describe('GST tab', () => {
  it('shows the figures and saves the Excel file for the chosen dates', async () => {
    const user = userEvent.setup()
    fakeBackend.on('reports:gst-summary', () => SUMMARY)
    fakeBackend.on('reports:gst-export', () => ({
      status: 'saved',
      fileName: 'gst_2026-10-19.xlsx',
      rows: 4
    }))
    renderApp('/reports?tab=gst&from=2026-10-19&to=2026-10-19')

    const table = await screen.findByRole('table', { name: 'Outward supplies and tax' })
    expect(within(table).getByText('Net outward supplies')).toBeTruthy()
    expect(within(table).getByText('₹900.00')).toBeTruthy()
    expect(screen.getByText(/Store GSTIN 27AAPFU0939F1ZV/)).toBeTruthy()
    const credit = screen.getByRole('region', { name: 'Input tax credit from purchases' })
    expect(within(credit).getByText('₹25.00')).toBeTruthy()
    expect(screen.getByText(/supplied inside the store/)).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Export to Excel' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('reports:gst-export')).toEqual([
        { from: '2026-10-19', to: '2026-10-19' }
      ])
    )
    expect(await screen.findByText('Saved gst_2026-10-19.xlsx.')).toBeTruthy()
  })

  it('shows the GST tab to a manager', async () => {
    fakeBackend.on('reports:gst-summary', () => SUMMARY)
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('manager') }
    renderApp('/reports?tab=gst&from=2026-10-19&to=2026-10-19')
    await screen.findByRole('table', { name: 'Outward supplies and tax' })
    expect(screen.getByRole('tab', { name: 'GST' })).toBeTruthy()
  })
})
