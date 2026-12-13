import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  DeviceSoldRow,
  DeviceStockRow,
  DevicesInStockReport,
  DevicesSoldReport,
  OpenClaimsReport,
  WarrantyReport
} from '@shared/ipc/contract'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const stockRow = (extra: Partial<DeviceStockRow>): DeviceStockRow => ({
  serialUnitId: 1,
  productName: 'Phone X',
  variantName: null,
  sku: 'PHONE-X',
  serialPrimary: 'SN-1',
  serialSecondary: null,
  isPlaceholder: false,
  status: 'IN_STOCK',
  statusAt: Date.UTC(2026, 10, 1, 6, 0),
  receivedAt: Date.UTC(2026, 10, 1, 6, 0),
  supplierName: 'Sri Balaji Traders',
  receiptNumber: 'GRN000001',
  ...extra
})

const TOTALS = { inStock: 2, faulty: 1, writtenOff: 0, sold: 3, placeholdersOpen: 1 }

function serve(modules: ('grocery' | 'electronics')[] = ['grocery', 'electronics']): void {
  fakeBackend.on('store:get-profile', () => ({ ...STORE, enabledModules: modules }))
  fakeBackend.on('reports:devices-in-stock', (filter): DevicesInStockReport =>
    filter.status === 'FAULTY'
      ? {
          items: [stockRow({ serialUnitId: 3, serialPrimary: 'SN-3', status: 'FAULTY' })],
          total: 1,
          totals: TOTALS
        }
      : {
          items: [
            stockRow({}),
            stockRow({
              serialUnitId: 2,
              serialPrimary: 'PENDING-SERIAL-2',
              isPlaceholder: true,
              supplierName: null,
              receiptNumber: null
            })
          ],
          total: 2,
          totals: TOTALS
        }
  )
}

describe('device reports on the Reports screen (M19-16 to M19-18)', () => {
  it('shows the three device tabs only while Electronics is on', async () => {
    serve(['grocery'])
    renderApp('/reports')
    await screen.findByRole('tab', { name: 'Stock' })
    expect(screen.queryByRole('tab', { name: 'Devices in stock' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Warranty' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Devices sold' })).toBeNull()
  })

  it('has the three tabs when Electronics is on', async () => {
    serve()
    renderApp('/reports')
    expect(await screen.findByRole('tab', { name: 'Devices in stock' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Warranty' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Devices sold' })).toBeTruthy()
  })

  describe('devices in stock', () => {
    it('lists each device with its receipt and supplier, and marks a placeholder', async () => {
      serve()
      renderApp('/reports?tab=devicesInStock')
      const table = await screen.findByRole('table', { name: 'Devices' })
      const row = within(table).getByText('SN-1').closest('tr')!
      expect(row.textContent).toContain('Phone X')
      expect(row.textContent).toContain('Sri Balaji Traders')
      expect(row.textContent).toContain('GRN000001')
      expect(row.textContent).toContain('In stock')
      const pending = within(table).getByText('PENDING-SERIAL-2').closest('tr')!
      expect(pending.textContent).toContain('No real serial number yet')
      expect(pending.textContent).toContain('Stock adjustment')
      expect(fakeBackend.callsTo('reports:devices-in-stock')[0]).toMatchObject({
        status: 'IN_STOCK'
      })
    })

    it('shows the totals by status', async () => {
      serve()
      renderApp('/reports?tab=devicesInStock')
      await screen.findByRole('table', { name: 'Devices' })
      expect(screen.getByText('Faulty').closest('div')!.textContent).toContain('1')
      expect(
        screen.getByText('Returned faulty and set aside. Not for sale, and not counted in stock.')
      ).toBeTruthy()
    })

    it('has a Faulty filter and saves what is on screen as CSV', async () => {
      const user = userEvent.setup()
      serve()
      fakeBackend.on('reports:export', () => ({ status: 'saved', fileName: 'd.csv', rows: 1 }))
      renderApp('/reports?tab=devicesInStock')
      await screen.findByRole('table', { name: 'Devices' })
      await user.selectOptions(screen.getByLabelText('Show'), 'FAULTY')
      const table = await screen.findByRole('table', { name: 'Devices' })
      await within(table).findByText('SN-3')
      expect(within(table).getByText('SN-3').closest('tr')!.textContent).toContain('Faulty')
      await user.click(screen.getByRole('button', { name: 'Export CSV' }))
      await waitFor(() =>
        expect(fakeBackend.callsTo('reports:export')).toEqual([
          { report: 'devices-in-stock', status: 'FAULTY' }
        ])
      )
    })

    it('has a With supplier filter for devices sent back (M15-21)', async () => {
      const user = userEvent.setup()
      serve()
      renderApp('/reports?tab=devicesInStock')
      await screen.findByRole('table', { name: 'Devices' })
      await user.selectOptions(screen.getByLabelText('Show'), 'WITH_SUPPLIER')
      await waitFor(() =>
        expect(
          fakeBackend
            .callsTo('reports:devices-in-stock')
            .some((c) => (c as { status?: string }).status === 'WITH_SUPPLIER')
        ).toBe(true)
      )
    })

    it('can show only the devices with no real serial number', async () => {
      const user = userEvent.setup()
      serve()
      renderApp('/reports?tab=devicesInStock')
      await screen.findByRole('table', { name: 'Devices' })
      await user.click(screen.getByLabelText('Only devices with no real serial number'))
      await waitFor(() =>
        expect(fakeBackend.callsTo('reports:devices-in-stock').at(-1)).toMatchObject({
          placeholdersOnly: true
        })
      )
    })
  })

  describe('warranty', () => {
    const REPORT: WarrantyReport = {
      asOf: '2026-12-08',
      withinDays: 30,
      counts: { within30: 1, within60: 2, within90: 3 },
      items: [
        {
          serialUnitId: 1,
          productName: 'Phone X',
          variantName: null,
          serialPrimary: 'SN-1',
          serialSecondary: null,
          isPlaceholder: false,
          saleId: 5,
          invoiceNumber: 'INV000005',
          soldAt: Date.UTC(2025, 11, 20, 6, 0),
          customerName: 'Meena Stores',
          customerPhone: '+91 98765 43210',
          warrantyMonths: 12,
          endsOn: '2026-12-20',
          daysLeft: 12
        }
      ]
    }

    it('lists warranties ending soon with the customer, and the counts for 30, 60 and 90 days', async () => {
      serve()
      fakeBackend.on('reports:warranty', () => REPORT)
      renderApp('/reports?tab=warranty')
      const table = await screen.findByRole('table', { name: 'Warranties ending soon' })
      const row = within(table).getByText('INV000005').closest('tr')!
      expect(row.textContent).toContain('Meena Stores')
      expect(row.textContent).toContain('20 Dec 2026')
      expect(row.textContent).toContain('12 days left')
      expect(screen.getByText('Ending in 60 days').closest('div')!.textContent).toContain('2')
      expect(fakeBackend.callsTo('reports:warranty')).toEqual([{ withinDays: 30 }])
    })

    it('looks 60 or 90 days ahead and saves that as CSV', async () => {
      const user = userEvent.setup()
      serve()
      fakeBackend.on('reports:warranty', (filter) => ({ ...REPORT, withinDays: filter.withinDays }))
      fakeBackend.on('reports:export', () => ({ status: 'saved', fileName: 'w.csv', rows: 1 }))
      renderApp('/reports?tab=warranty')
      await screen.findByRole('table', { name: 'Warranties ending soon' })
      await user.click(screen.getByRole('button', { name: 'Next 90 days' }))
      await waitFor(() =>
        expect(fakeBackend.callsTo('reports:warranty').at(-1)).toEqual({ withinDays: 90 })
      )
      const ending = screen.getByRole('region', { name: 'Warranties ending soon' })
      await user.click(within(ending).getByRole('button', { name: 'Export CSV' }))
      await waitFor(() =>
        expect(fakeBackend.callsTo('reports:export')).toEqual([
          { report: 'warranty', withinDays: 90 }
        ])
      )
    })

    const CLAIMS: OpenClaimsReport = {
      asOf: '2026-12-09',
      items: [
        {
          claimId: 4,
          claimNumber: 'WCL000004',
          openedOn: '2026-10-01',
          daysOpen: 70,
          status: 'SENT',
          outOfWarranty: true,
          productName: 'Phone X',
          variantName: null,
          serialPrimary: 'SN-4',
          serialSecondary: null,
          invoiceNumber: 'INV000004',
          customerName: 'Meena Stores',
          customerPhone: null,
          problem: 'Screen flickers',
          serviceCentre: 'Brand service centre'
        }
      ],
      byAge: [
        { label: '0–7 days', count: 0 },
        { label: '8–30 days', count: 0 },
        { label: '31–60 days', count: 0 },
        { label: 'Over 60 days', count: 1 }
      ],
      byProduct: [{ productName: 'Phone X', variantName: null, count: 1, oldestDays: 70 }],
      outOfWarranty: 1
    }

    it('lists open claims oldest first, by age and by product, and saves them as CSV', async () => {
      const user = userEvent.setup()
      serve()
      fakeBackend.on('reports:warranty', () => REPORT)
      fakeBackend.on('reports:open-claims', () => CLAIMS)
      fakeBackend.on('reports:export', () => ({ status: 'saved', fileName: 'c.csv', rows: 1 }))
      renderApp('/reports?tab=warranty')
      const table = await screen.findByRole('table', { name: 'Open warranty claims' })
      const row = within(table).getByText('WCL000004').closest('tr')!
      expect(row.textContent).toContain('With the service centre')
      expect(row.textContent).toContain('Out of warranty')
      expect(row.textContent).toContain('70 days')
      expect(row.textContent).toContain('Since 1 Oct 2026')
      expect(row.textContent).toContain('At Brand service centre')
      expect(screen.getByText('Open over 60 days').closest('div')!.textContent).toContain('1')
      const products = screen.getByRole('table', { name: 'Open claims by product' })
      expect(within(products).getByText('Phone X').closest('tr')!.textContent).toContain('70 days')
      expect(screen.getByText('1 open claim is for a device out of warranty.')).toBeTruthy()
      const claims = screen.getByRole('region', { name: 'Open warranty claims' })
      await user.click(within(claims).getByRole('button', { name: 'Export CSV' }))
      await waitFor(() =>
        expect(fakeBackend.callsTo('reports:export')).toEqual([{ report: 'open-claims' }])
      )
    })

    it('says so when no claim is open', async () => {
      serve()
      fakeBackend.on('reports:warranty', () => REPORT)
      renderApp('/reports?tab=warranty')
      expect(await screen.findByText('No open warranty claims')).toBeTruthy()
      expect(screen.queryByRole('table', { name: 'Open claims by product' })).toBeNull()
    })
  })

  describe('devices sold', () => {
    const SOLD_ROW = (extra: Partial<DeviceSoldRow>): DeviceSoldRow => ({
      serialUnitId: 1,
      productName: 'Phone X',
      variantName: null,
      serialPrimary: 'SN-1',
      serialSecondary: null,
      isPlaceholder: false,
      saleId: 5,
      invoiceNumber: 'INV000005',
      soldAt: Date.UTC(2026, 11, 7, 6, 0),
      customerName: 'Meena Stores',
      customerPhone: null,
      warrantyEndsOn: '2027-12-07',
      returned: false,
      ...extra
    })
    const REPORT: DevicesSoldReport = {
      from: '2026-12-07',
      to: '2026-12-07',
      items: [
        SOLD_ROW({}),
        SOLD_ROW({
          serialUnitId: 2,
          serialPrimary: 'PENDING-SERIAL-2',
          isPlaceholder: true,
          saleId: 6,
          invoiceNumber: 'INV000006',
          customerName: null,
          warrantyEndsOn: null,
          returned: true
        })
      ],
      total: 2,
      totals: { sold: 2, returned: 1, placeholders: 1 },
      byDay: [{ date: '2026-12-07', count: 2 }],
      byProduct: [{ productName: 'Phone X', variantName: null, count: 2 }]
    }

    it('lists the devices with buyer, invoice and warranty end, and the totals by day and product', async () => {
      serve()
      fakeBackend.on('reports:devices-sold', () => REPORT)
      renderApp('/reports?tab=devicesSold&from=2026-12-07&to=2026-12-07')
      const table = await screen.findByRole('table', { name: 'Devices sold' })
      const row = within(table).getByText('INV000005').closest('tr')!
      expect(row.textContent).toContain('Meena Stores')
      expect(row.textContent).toContain('7 Dec 2027')
      const second = within(table).getByText('INV000006').closest('tr')!
      expect(second.textContent).toContain('Came back')
      expect(second.textContent).toContain('No real serial number yet')
      expect(second.textContent).toContain('Walk-in')
      expect(second.textContent).toContain('No warranty')

      const byDay = screen.getByRole('table', { name: 'Devices sold by day' })
      expect(within(byDay).getByText('7 Dec 2026').closest('tr')!.textContent).toContain('2')
      const byProduct = screen.getByRole('table', { name: 'Devices sold by product' })
      expect(within(byProduct).getByText('Phone X').closest('tr')!.textContent).toContain('2')
      expect(fakeBackend.callsTo('reports:devices-sold')[0]).toMatchObject({
        from: '2026-12-07',
        to: '2026-12-07'
      })
    })

    it('saves the period on screen as CSV', async () => {
      const user = userEvent.setup()
      serve()
      fakeBackend.on('reports:devices-sold', () => REPORT)
      fakeBackend.on('reports:export', () => ({ status: 'saved', fileName: 's.csv', rows: 2 }))
      renderApp('/reports?tab=devicesSold&from=2026-12-07&to=2026-12-07')
      await screen.findByRole('table', { name: 'Devices sold' })
      await user.click(screen.getByRole('button', { name: 'Export CSV' }))
      await waitFor(() =>
        expect(fakeBackend.callsTo('reports:export')).toEqual([
          { report: 'devices-sold', from: '2026-12-07', to: '2026-12-07' }
        ])
      )
    })
  })
})
