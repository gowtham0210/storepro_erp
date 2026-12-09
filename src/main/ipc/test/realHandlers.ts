import type { Testbed } from '../../auth/test/testbed'
import { ConnectivityMonitor } from '../../connectivity/connectivityMonitor'
import { createTestLogger } from '../../test/helpers'
import { createHandlers } from '../handlers'
import type { HandlerMap } from '../serviceHost'
import { createIpcHarness, type IpcHarness } from './harness'

/** Every real handler, wired to a testbed's services, behind the real service host. */
export function createRealIpc(bed: Testbed): IpcHarness & { handlers: HandlerMap } {
  const handlers = createHandlers({
    logger: createTestLogger(),
    getAppInfo: () => ({
      name: 'StorePro',
      version: '1.0.0',
      platform: 'win32',
      arch: 'x64',
      isPackaged: false,
      versions: { electron: '44', chrome: '152', node: '24' }
    }),
    getStartupStatus: () => ({
      recoveredFromUncleanShutdown: false,
      previousSessionStartedAt: null
    }),
    auth: bed.auth,
    users: bed.userService,
    auditLog: bed.auditLogService,
    store: bed.storeService,
    modules: bed.moduleService,
    catalog: bed.catalogService,
    products: bed.productService,
    imports: bed.productImportService,
    customerImports: bed.customerImportService,
    backups: bed.backupService,
    pricing: bed.pricingService,
    inventory: bed.inventoryService,
    serials: bed.serialService,
    serialStock: bed.serialStockService,
    deviceReports: bed.deviceReportService,
    warrantyClaims: bed.warrantyClaimService,
    payments: bed.paymentService,
    sales: bed.salesService,
    printing: bed.printingService,
    suppliers: bed.supplierService,
    purchases: bed.purchaseService,
    supplierAccounts: bed.supplierAccountService,
    supplierReturns: bed.supplierReturnService,
    expenses: bed.expenseService,
    customers: bed.customerService,
    credit: bed.creditService,
    returns: bed.returnService,
    exchanges: bed.exchangeService,
    returnReasons: bed.returnReasonService,
    priceLists: bed.priceListService,
    priceListImports: bed.priceListImportService,
    offers: bed.offerService,
    priceResolver: bed.priceResolver,
    reports: bed.reportService,
    connectivity: new ConnectivityMonitor({
      isOnline: () => true,
      clock: bed.clock,
      logger: createTestLogger()
    })
  })
  return {
    handlers,
    ...createIpcHarness(handlers, {
      authorizer: bed.auth,
      isSetupComplete: () => bed.storeService.isConfigured(),
      isModuleEnabled: (code) => bed.moduleService.isEnabled(code)
    })
  }
}
