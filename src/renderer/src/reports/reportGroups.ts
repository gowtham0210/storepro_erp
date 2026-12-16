export const TABS = [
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

export type TabId = (typeof TABS)[number][0]

export interface ReportItem {
  id: TabId
  label: string
}

export interface ReportGroup {
  heading: string | null
  items: readonly ReportItem[]
}

export interface ReportVisibility {
  canSeeProfit: boolean
  gst: boolean
  electronics: boolean
}

/** M19-16 to M19-18: these belong to the Electronics module. */
const DEVICE_TABS: readonly TabId[] = ['devicesInStock', 'warranty', 'devicesSold']

/** These show things as they stand today, so they have no period. */
export const AS_OF_NOW: readonly TabId[] = [
  'stock',
  'reminders',
  'receivables',
  'payables',
  'openDocuments',
  'devicesInStock',
  'warranty'
]

const LABELS = Object.fromEntries(TABS) as Record<TabId, string>
const entry = (id: TabId): ReportItem => ({ id, label: LABELS[id] })

export const REPORT_GROUPS: readonly ReportGroup[] = [
  {
    heading: null,
    items: [entry('overview')]
  },
  {
    heading: 'Sales',
    items: [
      entry('sales'),
      entry('salesBy'),
      entry('products'),
      entry('partyItems'),
      entry('discounts'),
      entry('returns'),
      entry('openDocuments')
    ]
  },
  {
    heading: 'Stock and purchases',
    items: [entry('stock'), entry('stockDetail'), entry('movements'), entry('purchases')]
  },
  {
    heading: 'Accounts',
    items: [entry('profit'), entry('dayBook'), entry('expenses'), entry('gst')]
  },
  {
    heading: 'Money owed',
    items: [entry('receivables'), entry('payables'), entry('reminders')]
  },
  {
    heading: 'Devices',
    items: [entry('devicesInStock'), entry('warranty'), entry('devicesSold')]
  }
]

/** Keeps only the reports the person and store may see, dropping groups with nothing left. */
export function visibleReportGroups({
  canSeeProfit,
  gst,
  electronics
}: ReportVisibility): ReportGroup[] {
  const visible = (id: TabId): boolean =>
    (id !== 'profit' || canSeeProfit) &&
    (id !== 'gst' || gst) &&
    (electronics || !DEVICE_TABS.includes(id))

  return REPORT_GROUPS.map((group) => ({
    heading: group.heading,
    items: group.items.filter((item) => visible(item.id))
  })).filter((group) => group.items.length > 0)
}
