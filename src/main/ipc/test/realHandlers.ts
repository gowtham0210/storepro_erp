import type { Testbed } from '../../auth/test/testbed'
import { ConnectivityMonitor } from '../../connectivity/connectivityMonitor'
import { SampleShopService } from '../../demo/sampleShopService'
import { SteppedClock } from '../../lib/clock'
import { createTestLogger } from '../../test/helpers'
import { LicenceRepository } from '../../licence/licenceRepository'
import { LicenceService } from '../../licence/licenceService'
import { UpdateService } from '../../updates/updateService'
import { createHandlers } from '../handlers'
import type { HandlerMap } from '../serviceHost'
import { createIpcHarness, type IpcHarness } from './harness'

/** Every real handler, wired to a testbed's services, behind the real service host. */
export function createRealIpc(
  bed: Testbed,
  options: {
    licence?: LicenceService
    startRealShop?: () => void
    steppedClock?: SteppedClock
  } = {}
): IpcHarness & { handlers: HandlerMap } {
  // A test bed does not check the licence unless a test passes its own service.
  const licence =
    options.licence ??
    new LicenceService({
      repo: new LicenceRepository(bed.db, bed.clock),
      clock: bed.clock,
      publicKeyPem: '',
      serverUrl: 'http://127.0.0.1:1',
      machineCode: () => 'TEST-MACH-INE0-0000',
      appVersion: '0.0.0',
      enforced: false
    })
  const handlers = createHandlers({
    logger: createTestLogger(),
    licence,
    updates: new UpdateService({
      feedUrl: 'https://licence.example.com/updates/stable',
      serverUrl: 'https://licence.example.com',
      publicKeyPem: '',
      bucket: 0,
      appVersion: '1.0.0',
      unsupportedReason: 'Updates work in the installed StorePro.',
      port: {
        check: async () => false,
        download: async () => undefined,
        quitAndInstall: () => undefined
      },
      clock: bed.clock
    }),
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
    packLinks: bed.packLinkService,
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
    documents: bed.documentService,
    share: bed.shareService,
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
    sample: new SampleShopService({
      db: bed.db,
      clock: bed.clock,
      steppedClock: options.steppedClock ?? new SteppedClock(),
      store: bed.storeService,
      auth: bed.auth,
      logger: createTestLogger(),
      startRealShop: options.startRealShop ?? (() => undefined)
    }),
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
      isModuleEnabled: (code) => bed.moduleService.isEnabled(code),
      ...(options.licence ? { isLicensed: () => licence.isUsable() } : {})
    })
  }
}
