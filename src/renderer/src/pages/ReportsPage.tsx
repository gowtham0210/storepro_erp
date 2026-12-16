import { useSearchParams } from 'react-router'
import { useCan } from '../auth/permissions'
import { Button, PageHeader } from '../components/ui'
import { DevicesInStockTab } from '../electronics/DevicesInStockTab'
import { DevicesSoldTab } from '../electronics/DevicesSoldTab'
import { WarrantyTab } from '../electronics/WarrantyTab'
import { useEnabledModules, useStore } from '../store/storeContext'
import { GstTab } from '../reports/GstTab'
import { ExpensesTab } from '../reports/ExpensesTab'
import { MovementsTab } from '../reports/MovementsTab'
import { DayBookTab } from '../reports/DayBookTab'
import { DiscountsTab } from '../reports/DiscountsTab'
import { OpenDocumentsTab } from '../reports/OpenDocumentsTab'
import { PayablesTab } from '../reports/PayablesTab'
import { OverviewTab } from '../reports/OverviewTab'
import { PartyItemsTab } from '../reports/PartyItemsTab'
import { ProductsTab } from '../reports/ProductsTab'
import { ProfitTab } from '../reports/ProfitTab'
import { PurchasesTab } from '../reports/PurchasesTab'
import { ReceivablesTab } from '../reports/ReceivablesTab'
import { RemindersTab } from '../reports/RemindersTab'
import { ReturnsTab } from '../reports/ReturnsTab'
import { ReportRange } from '../reports/ReportRange'
import { SalesByTab } from '../reports/SalesByTab'
import { SalesTab } from '../reports/SalesTab'
import { StockDetailTab } from '../reports/StockDetailTab'
import { StockTab } from '../reports/StockTab'
import { useReportRange } from '../reports/useReportRange'

const TABS = [
  ['overview', 'Overview'],
  ['sales', 'Sales'],
  ['dayBook', 'Day book'],
  ['salesBy', 'Sales by'],
  ['products', 'Top items'],
  ['partyItems', 'Items by party'],
  ['stock', 'Stock'],
  ['stockDetail', 'Stock detail'],
  ['movements', 'Stock movements'],
  ['purchases', 'Purchases'],
  ['expenses', 'Expenses'],
  ['returns', 'Returns'],
  ['profit', 'Profit'],
  ['discounts', 'Discounts'],
  ['gst', 'GST'],
  ['reminders', 'Credit reminders'],
  ['receivables', 'Owed to us'],
  ['payables', 'We owe'],
  ['openDocuments', 'Orders and challans'],
  ['devicesInStock', 'Devices in stock'],
  ['warranty', 'Warranty'],
  ['devicesSold', 'Devices sold']
] as const

/** M19-16 to M19-18: these belong to the Electronics module. */
const DEVICE_TABS: TabId[] = ['devicesInStock', 'warranty', 'devicesSold']

type TabId = (typeof TABS)[number][0]

/** These show things as they stand today, so they have no period. */
const AS_OF_NOW: TabId[] = [
  'stock',
  'reminders',
  'receivables',
  'payables',
  'openDocuments',
  'devicesInStock',
  'warranty'
]

/** M19: the dashboard and reports. Each figure's meaning is defined in `src/shared/reports.ts`. */
export default function ReportsPage(): React.JSX.Element {
  const [params, setParams] = useSearchParams()
  const range = useReportRange()
  const can = useCan()
  // Profit is for people who may see it; the others never see the tab.
  const electronics = useEnabledModules().includes('electronics')
  // GST is for stores in India that are registered for it.
  const store = useStore()
  const gst = store.countryCode === 'IN' && Boolean(store.taxRegistrationNumber)
  const tabs = TABS.filter(
    ([id]) =>
      (id !== 'profit' || can('report.profit')) &&
      (id !== 'gst' || gst) &&
      (electronics || !DEVICE_TABS.includes(id))
  )
  const requested = params.get('tab')
  const tab: TabId = tabs.some(([id]) => id === requested) ? (requested as TabId) : 'overview'
  // Stock is as of now, so it has no period.
  const usesPeriod = !AS_OF_NOW.includes(tab)

  const choose = (id: TabId): void =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (id === 'overview') next.delete('tab')
        else next.set('tab', id)
        next.delete('page')
        return next
      },
      { replace: true }
    )

  return (
    <>
      <PageHeader
        title="Reports"
        description="Sales, stock, purchases and expenses, by the store's own days. Gross sales, discounts, tax, refunds and collections are kept apart."
      />
      <div role="tablist" aria-label="Reports" className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([id, label]) => (
          <Button
            key={id}
            role="tab"
            aria-selected={tab === id}
            variant={tab === id ? 'primary' : 'secondary'}
            onClick={() => choose(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      {usesPeriod && <ReportRange range={range} />}
      {tab === 'overview' && <OverviewTab range={range} />}
      {tab === 'sales' && <SalesTab range={range} />}
      {tab === 'salesBy' && <SalesByTab range={range} />}
      {tab === 'products' && <ProductsTab range={range} />}
      {tab === 'partyItems' && <PartyItemsTab range={range} />}
      {tab === 'stock' && <StockTab />}
      {tab === 'stockDetail' && <StockDetailTab range={range} />}
      {tab === 'movements' && <MovementsTab range={range} />}
      {tab === 'purchases' && <PurchasesTab range={range} />}
      {tab === 'expenses' && <ExpensesTab range={range} />}
      {tab === 'returns' && <ReturnsTab range={range} />}
      {tab === 'dayBook' && <DayBookTab range={range} />}
      {tab === 'profit' && <ProfitTab range={range} />}
      {tab === 'discounts' && <DiscountsTab range={range} />}
      {tab === 'gst' && <GstTab range={range} />}
      {tab === 'reminders' && <RemindersTab />}
      {tab === 'receivables' && <ReceivablesTab />}
      {tab === 'payables' && <PayablesTab />}
      {tab === 'openDocuments' && <OpenDocumentsTab />}
      {tab === 'devicesInStock' && <DevicesInStockTab />}
      {tab === 'warranty' && <WarrantyTab />}
      {tab === 'devicesSold' && <DevicesSoldTab range={range} />}
    </>
  )
}
