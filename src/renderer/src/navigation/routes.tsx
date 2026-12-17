import { lazy, Suspense, type ReactNode } from 'react'
import { Navigate, type RouteObject } from 'react-router'
import { usePermissions } from '../auth/permissions'
import { Spinner } from '../components/ui/Spinner'
import { AppShell } from '../layout/AppShell'
import { PlaceholderPage } from '../pages/PlaceholderPage'
import { AccessDeniedPage, ModuleOffPage, NoScreensPage, NotFoundPage } from '../pages/StatusPages'
import { moduleManifest } from '@shared/modules'
import { useEnabledModules } from '../store/storeContext'
import {
  DEV_NAVIGATION,
  isItemVisible,
  NAVIGATION,
  visibleNavigation,
  type NavItem
} from './navigation'

const ComponentGallery = lazy(() => import('../pages/dev/ComponentGallery'))
const BillingPage = lazy(() => import('../pages/BillingPage'))
const SalesPage = lazy(() => import('../pages/SalesPage'))
const UsersPage = lazy(() => import('../pages/UsersPage'))
const AuditLogPage = lazy(() => import('../pages/AuditLogPage'))
const SettingsPage = lazy(() => import('../pages/SettingsPage'))
const ProductsPage = lazy(() => import('../pages/ProductsPage'))
const BulkUpdatePage = lazy(() => import('../pages/BulkUpdatePage'))
const InventoryPage = lazy(() => import('../pages/InventoryPage'))
const SuppliersPage = lazy(() => import('../pages/SuppliersPage'))
const PurchasesPage = lazy(() => import('../pages/PurchasesPage'))
const ExpensesPage = lazy(() => import('../pages/ExpensesPage'))
const CustomersPage = lazy(() => import('../pages/CustomersPage'))
const ReportsPage = lazy(() => import('../pages/ReportsPage'))
const PriceListsPage = lazy(() => import('../pages/PriceListsPage'))
const SerialsPage = lazy(() => import('../pages/SerialsPage'))
const DocumentsPage = lazy(() => import('../pages/DocumentsPage'))

/** Screens that exist; every other navigation item shows its placeholder. */
const SCREENS: Partial<Record<string, ReactNode>> = {
  billing: <BillingPage />,
  sales: <SalesPage />,
  products: <ProductsPage />,
  'price-lists': <PriceListsPage />,
  inventory: <InventoryPage />,
  purchases: <PurchasesPage />,
  expenses: <ExpensesPage />,
  customers: <CustomersPage />,
  quotations: <DocumentsPage kind="estimate" />,
  orders: <DocumentsPage kind="sale_order" />,
  challans: <DocumentsPage kind="delivery_challan" />,
  reports: <ReportsPage />,
  suppliers: <SuppliersPage />,
  serials: <SerialsPage />,
  users: <UsersPage />,
  audit: <AuditLogPage />,
  settings: <SettingsPage />
}

/**
 * The home screen: Billing for most people (cashiers are the most frequent
 * users, so start where the work happens), otherwise the first screen this
 * user may open.
 */
function Home(): React.JSX.Element {
  const modules = useEnabledModules()
  const permissions = usePermissions()
  const first = visibleNavigation(NAVIGATION, { modules, permissions })[0]?.items[0]
  return first ? <Navigate to={first.path} replace /> : <NoScreensPage />
}

/** Route-level guard: a hidden screen shows a clear "no access" page, never a blank one. */
function RequireAccess({
  item,
  children
}: {
  item: NavItem
  children: ReactNode
}): React.JSX.Element {
  const modules = useEnabledModules()
  const permissions = usePermissions()
  if (item.module !== undefined && !modules.includes(item.module)) {
    return (
      <ModuleOffPage
        screen={item.label}
        module={moduleManifest(item.module)?.name ?? item.module}
      />
    )
  }
  return isItemVisible(item, { modules, permissions }) ? (
    <>{children}</>
  ) : (
    <AccessDeniedPage screen={item.label} />
  )
}

export function createRoutes(options: { includeDevTools: boolean }): RouteObject[] {
  const screens: RouteObject[] = NAVIGATION.flatMap((group) => group.items).map((item) => ({
    path: item.path.slice(1),
    element: (
      <RequireAccess item={item}>
        <Suspense fallback={<Spinner label="Loading" />}>
          {SCREENS[item.id] ?? <PlaceholderPage item={item} />}
        </Suspense>
      </RequireAccess>
    )
  }))
  const productsItem = NAVIGATION.flatMap((group) => group.items).find(
    (item) => item.id === 'products'
  )
  const bulkRoute: RouteObject[] = productsItem
    ? [
        {
          path: 'products/bulk',
          element: (
            <RequireAccess
              item={{ ...productsItem, label: 'Bulk update', permission: 'product.manage' }}
            >
              <Suspense fallback={<Spinner label="Loading" />}>
                <BulkUpdatePage />
              </Suspense>
            </RequireAccess>
          )
        }
      ]
    : []
  const devTools: RouteObject[] = options.includeDevTools
    ? DEV_NAVIGATION.items.map((item) => ({
        path: item.path.slice(1),
        element: (
          <Suspense fallback={<Spinner label="Loading" />}>
            <ComponentGallery />
          </Suspense>
        )
      }))
    : []
  return [
    {
      path: '/',
      element: <AppShell />,
      children: [
        { index: true, element: <Home /> },
        // The packaged app's entry document, should anything load it by name.
        { path: 'index.html', element: <Home /> },
        ...screens,
        ...bulkRoute,
        ...devTools,
        { path: '*', element: <NotFoundPage /> }
      ]
    }
  ]
}
