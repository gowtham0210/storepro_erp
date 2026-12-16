import { useSearchParams } from 'react-router'
import { useCan } from '../auth/permissions'
import { PageHeader } from '../components/ui'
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
import { ReportList } from '../reports/ReportList'
import { ReportRange } from '../reports/ReportRange'
import { AS_OF_NOW, type TabId, visibleReportGroups } from '../reports/reportGroups'
import { SalesByTab } from '../reports/SalesByTab'
import { SalesTab } from '../reports/SalesTab'
import { StockDetailTab } from '../reports/StockDetailTab'
import { StockTab } from '../reports/StockTab'
import { useReportRange } from '../reports/useReportRange'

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
  const groups = visibleReportGroups({
    canSeeProfit: can('report.profit'),
    gst,
    electronics
  })
  const requested = params.get('tab')
  const tab: TabId = groups.some((group) => group.items.some((item) => item.id === requested))
    ? (requested as TabId)
    : 'overview'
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
      <div className="@container">
        <div className="grid grid-cols-1 gap-4 @min-[58rem]:grid-cols-[12rem_minmax(0,1fr)]">
          <ReportList groups={groups} selected={tab} onSelect={choose} />
          <div className="min-w-0">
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
          </div>
        </div>
      </div>
    </>
  )
}
