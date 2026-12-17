import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  app,
  dialog,
  ipcMain,
  Menu,
  net,
  powerMonitor,
  session,
  shell,
  type BrowserWindow
} from 'electron'
import type { AppInfo, StartupStatus } from '@shared/ipc/contract'
import { DEFAULT_CURRENCY, type CurrencyFormat } from '@shared/money'
import { AuditLog } from './audit/auditLog'
import { AuditLogReader } from './audit/auditLogReader'
import { AuditLogService } from './audit/auditLogService'
import { recordStartupEvents } from './audit/startupEvents'
import { AuthService } from './auth/authService'
import { LoginThrottle } from './auth/loginThrottle'
import { RecoveryKeyRepository } from './auth/recoveryKeyRepository'
import { OverrideGrants } from './auth/overrideGrants'
import { PasswordHasher } from './auth/passwords'
import { RoleRepository } from './auth/roleRepository'
import { BackupRepository } from './backup/backupRepository'
import { BackupService } from './backup/backupService'
import { createElectronBackupAdapter } from './backup/electronBackupAdapter'
import { CatalogRepository } from './catalog/catalogRepository'
import { CatalogService } from './catalog/catalogService'
import { PackLinkRepository } from './catalog/packLinkRepository'
import { PackLinkService } from './catalog/packLinkService'
import { ProductImportService } from './catalog/productImportService'
import { ProductRepository } from './catalog/productRepository'
import { ProductService } from './catalog/productService'
import { TaxClassRepository } from './catalog/taxClassRepository'
import { CustomerRepository } from './customers/customerRepository'
import { CreditLimits } from './credit/creditLimits'
import { CreditService } from './credit/creditService'
import { CreditSettingsRepository } from './credit/creditSettingsRepository'
import { CustomerLedgerRepository } from './credit/customerLedgerRepository'
import { CustomerImportService } from './customers/customerImportService'
import { CustomerService } from './customers/customerService'
import { ExpenseRepository } from './expenses/expenseRepository'
import { ExpenseService } from './expenses/expenseService'
import { ReportRepository } from './reports/reportRepository'
import { createElectronFileSaver } from './reports/electronFileSaver'
import { ReportService } from './reports/reportService'
import { ExchangeRepository } from './returns/exchangeRepository'
import { ExchangeService } from './returns/exchangeService'
import { NoInvoiceReturnRepository } from './returns/noInvoiceReturnRepository'
import { ReturnPolicyRepository } from './returns/returnPolicyRepository'
import { MarginGuard } from './pricing/marginGuard'
import { OfferRepository } from './pricing/offerRepository'
import { OfferService } from './pricing/offerService'
import { PriceListImportService } from './pricing/priceListImportService'
import { PriceListRepository } from './pricing/priceListRepository'
import { PriceListService } from './pricing/priceListService'
import { PriceResolver } from './pricing/priceResolver'
import { ReturnReasonRepository } from './returns/returnReasonRepository'
import { ReturnReasonService } from './returns/returnReasonService'
import { ReturnRepository } from './returns/returnRepository'
import { ReturnService } from './returns/returnService'
import { SerialRepository } from './electronics/serialRepository'
import { SerialService } from './electronics/serialService'
import { SerialReportRepository } from './electronics/serialReportRepository'
import { DeviceReportService } from './electronics/serialReportService'
import { WarrantyClaimRepository } from './electronics/warrantyClaimRepository'
import { WarrantyClaimService } from './electronics/warrantyClaimService'
import { SerialStockService } from './electronics/serialStockService'
import { InventoryRepository } from './inventory/inventoryRepository'
import { InventoryService } from './inventory/inventoryService'
import { PurchaseRepository } from './purchasing/purchaseRepository'
import { PurchaseService } from './purchasing/purchaseService'
import { SupplierRepository } from './purchasing/supplierRepository'
import { SupplierAccountService } from './purchasing/supplierAccountService'
import { SupplierLedgerRepository } from './purchasing/supplierLedgerRepository'
import { SupplierReturnRepository } from './purchasing/supplierReturnRepository'
import { SupplierReturnService } from './purchasing/supplierReturnService'
import { SupplierService } from './purchasing/supplierService'
import { PaymentRepository } from './payments/paymentRepository'
import { PaymentService } from './payments/paymentService'
import { PricingService } from './pricing/pricingService'
import { createElectronPrinterAdapter } from './printing/electronPrinterAdapter'
import { PrinterRepository } from './printing/printerRepository'
import { PrintingService } from './printing/printingService'
import { SalesRepository } from './sales/salesRepository'
import { ShareService } from './share/shareService'
import { SalesDocumentRepository } from './documents/salesDocumentRepository'
import { SalesDocumentService } from './documents/salesDocumentService'
import { SalesService } from './sales/salesService'
import { ConnectivityMonitor } from './connectivity/connectivityMonitor'
import { DatabaseIntegrityError, DatabaseTooNewError, openStoreDatabase, type Database } from './db'
import { createEventPublisher } from './ipc/events'
import { createHandlers } from './ipc/handlers'
import { LICENCE_PUBLIC_KEY, LICENCE_SERVER_URL } from './licence/licenceConfig'
import { LicenceRepository } from './licence/licenceRepository'
import { LicenceService } from './licence/licenceService'
import { machineCodeFor } from './licence/machineCode'
import { createElectronUpdaterPort } from './updates/electronUpdaterPort'
import { UPDATE_FEED_URL, UPDATE_PUBLIC_KEY } from './updates/updateConfig'
import { rolloutBucket } from './updates/rolloutBucket'
import { UpdateService } from './updates/updateService'
import { SteppedClock, systemClock, type Clock } from './lib/clock'
import { SampleShopService } from './demo/sampleShopService'
import {
  deleteStoreFiles,
  LICENCE_CARRY_FILE,
  restoreLicenceRows,
  saveLicenceRows
} from './demo/startRealShop'
import { registerIpcHandlers } from './ipc/serviceHost'
import { CrashHistory, RendererCrashGuard, SessionMarker } from './lifecycle/crashRecovery'
import { installMainProcessCrashHandlers, watchRendererHealth } from './lifecycle/processHandlers'
import { ShutdownCoordinator } from './lifecycle/shutdown'
import { createFileLogger, type Logger } from './logging/logger'
import {
  hardenSession,
  hardenWebContents,
  registerAppSchemePrivileged,
  serveRendererFromAppScheme
} from './security/hardening'
import { APP_ENTRY_URL, APP_ORIGIN, isAllowedOrigin, originOf } from './security/origins'
import { ModuleRepository } from './modules/moduleRepository'
import { ModuleService } from './modules/moduleService'
import { StoreRepository } from './store/storeRepository'
import { StoreService } from './store/storeService'
import { UserRepository } from './users/userRepository'
import { UserService } from './users/userService'
import { createMainWindow } from './window/mainWindow'
import { WindowStateStore } from './window/windowState'

const APP_USER_MODEL_ID = 'com.storepro.desktop'

// electron-vite sets this when running `npm run dev`.
const devServerUrl = app.isPackaged ? null : process.env['ELECTRON_RENDERER_URL'] || null
const devServerOrigin = devServerUrl === null ? null : originOf(devServerUrl)
const allowedOrigins = [devServerOrigin ?? APP_ORIGIN]

// End-to-end tests give every launch its own data folder (database, logs,
// single-instance lock). Never honoured by packaged builds.
const testUserDataDir = app.isPackaged ? undefined : process.env['STOREPRO_USER_DATA_DIR']
if (testUserDataDir) {
  app.setPath('userData', testUserDataDir)
  app.setAppLogsPath(join(testUserDataDir, 'logs'))
}

// These must run before the `ready` event.
// `--no-sandbox` is only needed in development containers running as root; every
// window still sets `sandbox: true` in its webPreferences.
if (!app.commandLine.hasSwitch('no-sandbox')) app.enableSandbox()
registerAppSchemePrivileged()

if (app.requestSingleInstanceLock()) {
  bootstrap()
} else {
  // Another StorePro window is already open; it will be focused instead.
  app.quit()
}

function bootstrap(): void {
  const userData = app.getPath('userData')
  const logger = createFileLogger({
    dir: app.getPath('logs'),
    minLevel: app.isPackaged ? 'info' : 'debug',
    mirrorToConsole: !app.isPackaged
  })
  installMainProcessCrashHandlers(logger, new CrashHistory(join(userData, 'crash-history.json')))

  logger.info('Starting StorePro', {
    version: app.getVersion(),
    electron: process.versions.electron,
    packaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch
  })

  app.setAppUserModelId(APP_USER_MODEL_ID)
  hardenWebContents(allowedOrigins, logger.child('security'))

  const shutdown = new ShutdownCoordinator({ logger: logger.child('shutdown') })
  let mainWindow: BrowserWindow | null = null

  let readyToQuit = false
  app.on('before-quit', (event) => {
    if (readyToQuit) return
    event.preventDefault()
    void shutdown.run('quit').finally(() => {
      readyToQuit = true
      app.quit()
    })
  })
  app.on('window-all-closed', () => app.quit())
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => app.quit())

  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app
    .whenReady()
    .then(() => {
      // A copy run from source shows the StorePro icon in the Mac Dock too (an installed copy has it built in).
      const dockIcon = join(app.getAppPath(), 'build', 'icon.png')
      if (process.platform === 'darwin' && !app.isPackaged && existsSync(dockIcon)) {
        app.dock?.setIcon(dockIcon)
      }
      mainWindow = start(logger, shutdown, userData)
    })
    .catch((error: unknown) => {
      logger.error('Startup failed', { error })
      dialog.showErrorBox('StorePro could not start', startupFailureMessage(error))
      app.exit(1)
    })
}

function start(logger: Logger, shutdown: ShutdownCoordinator, userData: string): BrowserWindow {
  const marker = new SessionMarker(join(userData, 'session.lock'))
  const startupStatus: StartupStatus = marker.begin(app.getVersion())
  if (startupStatus.recoveredFromUncleanShutdown) {
    logger.warn('Previous session ended unexpectedly; starting in recovery mode', {
      ...startupStatus
    })
  }
  // Registered first so it runs last: the marker is cleared only after every
  // other hook has finished.
  shutdown.register('session-marker', () => marker.end())

  const { db, migration, integrity } = openStoreDatabase({
    path: join(userData, 'data', 'storepro.db'),
    backupDir: join(userData, 'backups'),
    appVersion: app.getVersion(),
    verifyIntegrity: startupStatus.recoveredFromUncleanShutdown,
    clock: systemClock,
    logger: logger.child('db')
  })
  shutdown.register('database', () => {
    db.optimize()
    db.close()
  })
  // After "Start my real shop" replaced the data file: bring the licence and trial back.
  restoreLicenceRows(db, join(userData, LICENCE_CARRY_FILE), systemClock.now())

  if (app.isPackaged) Menu.setApplicationMenu(null)
  hardenSession(session.defaultSession, { devServerOrigin, logger: logger.child('security') })
  if (devServerUrl === null) serveRendererFromAppScheme(join(import.meta.dirname, '../renderer'))

  // Looked up only when needed (licence checks and help codes).
  const licenceRepository = new LicenceRepository(db, systemClock)
  const machineCode = (): string => machineCodeFor(licenceRepository.installId())

  // The sample shop dates its sales over the last weeks, so the services share a clock it can step back.
  const steppedClock = new SteppedClock()
  const services = createServices(db, logger, join(userData, 'backups'), steppedClock, machineCode)
  services.backups.startScheduler()
  shutdown.register('backup-scheduler', () => services.backups.stopScheduler())
  recordStartupEvents(services.audit, { migration, integrity, startup: startupStatus })

  // M08: watch the connection and tell the window when it changes.
  let window: BrowserWindow | null = null
  const publish = createEventPublisher(() => (window ? [window.webContents] : []))
  const connectivity = new ConnectivityMonitor({
    // Looked up on every check (not captured), so tests can stand in for it.
    isOnline: () => net.isOnline(),
    clock: systemClock,
    logger: logger.child('connectivity')
  })
  connectivity.onChange((status) => publish('connectivity:changed', status))
  connectivity.start()
  // After sleep or a locked screen the network may have changed while nobody was looking.
  powerMonitor.on('resume', () => connectivity.check())
  powerMonitor.on('unlock-screen', () => connectivity.check())
  shutdown.register('connectivity', () => connectivity.stop())

  // Release 1.3: the 15-day trial and the licence. A developer's own run (not packaged) is never
  // locked, so working on StorePro and the end-to-end tests are not affected.
  const licence = new LicenceService({
    repo: licenceRepository,
    clock: systemClock,
    publicKeyPem: LICENCE_PUBLIC_KEY,
    serverUrl: process.env['STOREPRO_LICENCE_URL'] ?? LICENCE_SERVER_URL,
    machineCode,
    appVersion: app.getVersion(),
    enforced: app.isPackaged || process.env['STOREPRO_ENFORCE_LICENCE'] === '1',
    fetch: (input, init) => net.fetch(input as string, init),
    logger: logger.child('licence')
  })
  // In-app updates: the owner checks, downloads and installs from Settings. A background check
  // runs after start and every few hours, and only shows a notice when something is found.
  const updateKey =
    process.env['STOREPRO_UPDATE_PUBLIC_KEY']?.replaceAll('\\n', '\n') ?? UPDATE_PUBLIC_KEY
  const updateFeedUrl = process.env['STOREPRO_UPDATE_URL'] ?? UPDATE_FEED_URL
  const updatesAllowed = app.isPackaged || process.env['STOREPRO_FORCE_UPDATES'] === '1'
  const updatesSupported = updatesAllowed && process.platform === 'win32' && updateKey !== ''
  const updates = new UpdateService({
    feedUrl: updateFeedUrl,
    // The release notes come from the same server as the update list.
    serverUrl: new URL(updateFeedUrl).origin,
    publicKeyPem: updateKey,
    bucket: rolloutBucket(licenceRepository.installId()),
    appVersion: app.getVersion(),
    unsupportedReason: updatesSupported
      ? null
      : !updatesAllowed
        ? 'Updates work in the installed StorePro, not in a developer run.'
        : process.platform !== 'win32'
          ? 'StorePro updates itself on Windows only.'
          : 'Updates are not set up in this version yet. Please install new versions from the download page.',
    port: updatesSupported
      ? createElectronUpdaterPort(updateFeedUrl, logger.child('updater'))
      : {
          check: async () => false,
          download: async () => undefined,
          quitAndInstall: () => undefined
        },
    clock: systemClock,
    fetch: (input, init) => net.fetch(input as string, init),
    logger: logger.child('updates'),
    onChange: (status) => publish('update:changed', status),
    // The data is closed cleanly first, so the installer never meets an open database.
    prepareForInstall: () => shutdown.run('update')
  })
  if (updatesSupported) {
    const quietCheck = (): void => void updates.check({ quiet: true })
    setTimeout(quietCheck, 60_000).unref()
    setInterval(quietCheck, 6 * 60 * 60 * 1000).unref()
  }
  // Quietly pick up a paid licence, an extension or a block when the internet is there.
  void licence.refresh()

  // "Start my real shop": keep the licence, close the data, delete the sample file, open again.
  const sample = new SampleShopService({
    db,
    clock: systemClock,
    steppedClock,
    store: services.store,
    auth: services.auth,
    logger: logger.child('sample'),
    startRealShop: () => {
      saveLicenceRows(db, join(userData, LICENCE_CARRY_FILE))
      // Later, so the screen gets its answer before the data closes.
      setTimeout(() => {
        void shutdown.run('start-real-shop').finally(() => {
          deleteStoreFiles(join(userData, 'data'))
          app.relaunch()
          app.exit(0)
        })
      }, 400)
    }
  })

  const unregisterIpc = registerIpcHandlers(
    ipcMain,
    createHandlers({
      logger,
      licence,
      updates,
      getAppInfo,
      getStartupStatus: () => startupStatus,
      ...services,
      connectivity,
      sample
    }),
    {
      isTrustedSender: (event) => isAllowedOrigin(event.senderFrame?.url ?? '', allowedOrigins),
      authorizer: services.auth,
      isSetupComplete: () => services.store.isConfigured(),
      isModuleEnabled: (code) => services.modules.isEnabled(code),
      isLicensed: () => licence.isUsable(),
      logger: logger.child('ipc')
    }
  )
  shutdown.register('ipc', unregisterIpc)

  window = createMainWindow({
    preloadPath: join(import.meta.dirname, '../preload/index.cjs'),
    rendererUrl: devServerUrl ?? APP_ENTRY_URL,
    stateStore: new WindowStateStore(join(userData, 'window-state.json')),
    enableDevTools: !app.isPackaged,
    logger: logger.child('window')
  })
  watchRendererHealth(window, logger.child('renderer-health'), new RendererCrashGuard())
  // Windows log-off or shutdown: the OS may terminate the process soon after.
  window.on('session-end', () => void shutdown.run('windows-session-end'))
  return window
}

/** Application services, wired once per run. */
function createServices(
  db: Database,
  logger: Logger,
  defaultBackupDir: string,
  clock: Clock,
  machineCode: () => string
): {
  audit: AuditLog
  auth: AuthService
  users: UserService
  auditLog: AuditLogService
  store: StoreService
  modules: ModuleService
  catalog: CatalogService
  products: ProductService
  packLinks: PackLinkService
  imports: ProductImportService
  customerImports: CustomerImportService
  backups: BackupService
  pricing: PricingService
  inventory: InventoryService
  serials: SerialService
  serialStock: SerialStockService
  deviceReports: DeviceReportService
  warrantyClaims: WarrantyClaimService
  payments: PaymentService
  sales: SalesService
  documents: SalesDocumentService
  share: ShareService
  printing: PrintingService
  suppliers: SupplierService
  purchases: PurchaseService
  supplierAccounts: SupplierAccountService
  supplierReturns: SupplierReturnService
  expenses: ExpenseService
  customers: CustomerService
  credit: CreditService
  returns: ReturnService
  exchanges: ExchangeService
  returnReasons: ReturnReasonService
  priceLists: PriceListService
  priceListImports: PriceListImportService
  offers: OfferService
  priceResolver: PriceResolver
  reports: ReportService
} {
  const audit = new AuditLog(db, clock)
  const userRepository = new UserRepository(db, clock)
  const roles = new RoleRepository(db, clock)
  const hasher = new PasswordHasher()
  const throttle = new LoginThrottle(db, clock)
  const auth = new AuthService({
    db,
    users: userRepository,
    roles,
    overrides: new OverrideGrants(clock),
    hasher,
    throttle,
    recovery: new RecoveryKeyRepository(db, clock),
    audit,
    logger: logger.child('auth'),
    machineCode,
    helpCodePublicKey: LICENCE_PUBLIC_KEY,
    clock
  })
  const users = new UserService({ db, users: userRepository, roles, hasher, throttle, audit })
  const auditLog = new AuditLogService(new AuditLogReader(db, clock))
  const storeRepository = new StoreRepository(db, clock)
  const taxClasses = new TaxClassRepository(db, clock)
  const store = new StoreService({ db, store: storeRepository, taxClasses, auth, audit })
  const modules = new ModuleService({ db, modules: new ModuleRepository(db, clock), audit })
  const catalogRepository = new CatalogRepository(db, clock)
  const catalog = new CatalogService({ db, catalog: catalogRepository, taxClasses, audit })
  const packLinkRepository = new PackLinkRepository(db, clock)
  const serialRepository = new SerialRepository(db, clock)
  const serials = new SerialService({
    db,
    serials: serialRepository,
    modules,
    audit,
    store: storeRepository,
    clock,
    hasPackLinks: (productId) => packLinkRepository.forProduct(productId).length > 0
  })
  const productRepository = new ProductRepository(db, clock)
  const printerRepository = new PrinterRepository(db, clock)
  const inventoryRepository = new InventoryRepository(db, clock)
  const packLinks = new PackLinkService({
    db,
    links: packLinkRepository,
    products: productRepository,
    catalog: catalogRepository,
    inventory: inventoryRepository,
    audit,
    currency: () => storeRepository.get()?.currency ?? DEFAULT_CURRENCY,
    tracksSerials: (productId) => serials.tracksSerials(productId)
  })
  const products = new ProductService({
    db,
    products: productRepository,
    catalog: catalogRepository,
    taxClasses,
    audit,
    currency: () => storeRepository.get()?.currency ?? DEFAULT_CURRENCY,
    tracksSerials: (productId) => serials.tracksSerials(productId),
    packLinks: packLinkRepository,
    packCosts: packLinks,
    weighBarcodeConfig: () =>
      modules.isEnabled('grocery')
        ? printerRepository.getWeighBarcodeSettings()
        : { enabled: false, weightPrefix: '20', pricePrefix: '21' }
  })
  const imports = new ProductImportService({
    db,
    products: productRepository,
    catalog: catalogRepository,
    taxClasses,
    audit,
    currency: () => storeRepository.get()?.currency ?? DEFAULT_CURRENCY
  })
  const backups = new BackupService({
    db,
    backups: new BackupRepository(db, clock),
    store: storeRepository,
    audit,
    clock,
    logger: logger.child('backup'),
    defaultBackupDir,
    appVersion: app.getVersion(),
    adapter: createElectronBackupAdapter()
  })
  const pricing = new PricingService({ db, store: storeRepository, taxClasses, audit })
  const inventory = new InventoryService({
    db,
    inventory: inventoryRepository,
    store: storeRepository,
    audit,
    serials
  })
  const serialStock = new SerialStockService({
    db,
    serials: serialRepository,
    serialService: serials,
    inventory,
    modules
  })
  const paymentsRepository = new PaymentRepository(db, clock)
  const payments = new PaymentService({ db, payments: paymentsRepository, audit })
  const salesRepository = new SalesRepository(db, clock, paymentsRepository)
  const customerRepository = new CustomerRepository(db, clock)
  const creditSettingsRepository = new CreditSettingsRepository(db, clock)
  const customerLedgerRepository = new CustomerLedgerRepository(db, clock)
  const creditLimits = new CreditLimits({
    customers: customerRepository,
    settings: creditSettingsRepository,
    ledger: customerLedgerRepository
  })
  const priceListRepository = new PriceListRepository(db, clock)
  const priceListCurrency = (): CurrencyFormat =>
    storeRepository.get()?.currency ?? DEFAULT_CURRENCY
  const offerRepository = new OfferRepository(db, clock)
  const priceResolver = new PriceResolver({
    lists: priceListRepository,
    offers: offerRepository,
    clock,
    timeZone: () => storeRepository.get()?.timeZone ?? 'Asia/Kolkata'
  })
  const sales = new SalesService({
    db,
    sales: salesRepository,
    payments,
    pricing,
    prices: priceResolver,
    inventory,
    store: storeRepository,
    audit,
    creditLimits,
    serials,
    packs: packLinks
  })
  const printing = new PrintingService({
    db,
    printers: printerRepository,
    sales: salesRepository,
    customers: customerRepository,
    returnPolicy: new ReturnPolicyRepository(db, clock),
    exchanges: new ExchangeRepository(db, clock),
    returns: new ReturnRepository(db, clock, paymentsRepository),
    noInvoiceReturns: new NoInvoiceReturnRepository(db, clock),
    serials,
    products: productRepository,
    store: storeRepository,
    modules,
    audit,
    adapter: createElectronPrinterAdapter()
  })
  const documents = new SalesDocumentService({
    db,
    documents: new SalesDocumentRepository(db, clock),
    sales,
    inventory,
    tracksSerials: (variantId) => serialRepository.variantInfo(variantId)?.tracksSerials === true,
    printing,
    customers: customerRepository,
    store: storeRepository,
    audit,
    clock,
    packs: packLinks
  })
  sales.bindDocuments(documents)
  const supplierRepository = new SupplierRepository(db, clock)
  const suppliers = new SupplierService({
    db,
    suppliers: supplierRepository,
    audit,
    timeZone: () => storeRepository.get()?.timeZone ?? 'Asia/Kolkata',
    clock,
    chargesGst: () => pricing.rules().regime === 'gst'
  })
  const purchases = new PurchaseService({
    db,
    purchases: new PurchaseRepository(db, clock),
    suppliers: supplierRepository,
    audit,
    currency: () => storeRepository.get()?.currency ?? DEFAULT_CURRENCY,
    timeZone: () => storeRepository.get()?.timeZone ?? 'Asia/Kolkata',
    clock,
    serials,
    packCosts: packLinks
  })
  const supplierAccounts = new SupplierAccountService({
    db,
    suppliers: supplierRepository,
    ledger: new SupplierLedgerRepository(db, clock),
    store: storeRepository,
    audit,
    clock,
    printing
  })
  const supplierReturns = new SupplierReturnService({
    db,
    suppliers: supplierRepository,
    ledger: new SupplierLedgerRepository(db, clock),
    returns: new SupplierReturnRepository(db, clock),
    store: storeRepository,
    audit,
    clock,
    serials,
    packs: packLinks
  })
  const expenses = new ExpenseService({
    db,
    expenses: new ExpenseRepository(db, clock),
    payments: paymentsRepository,
    audit,
    currency: () => storeRepository.get()?.currency ?? DEFAULT_CURRENCY
  })
  const customers = new CustomerService({
    db,
    customers: customerRepository,
    audit,
    creditSettings: creditSettingsRepository,
    clock,
    timeZone: () => storeRepository.get()?.timeZone ?? 'Asia/Kolkata',
    chargesGst: () => pricing.rules().regime === 'gst'
  })
  const credit = new CreditService({
    db,
    customers: customerRepository,
    settings: creditSettingsRepository,
    ledger: customerLedgerRepository,
    limits: creditLimits,
    payments: paymentsRepository,
    printing,
    store: storeRepository,
    audit,
    clock,
    devices: { forCustomer: (actor, customerId) => serials.customerDevices(actor, customerId) }
  })
  documents.bindCredit(credit)
  const share = new ShareService({
    db,
    store: storeRepository,
    customers: customerRepository,
    sales,
    documents,
    creditLimits,
    audit,
    adapter: { openExternal: (url) => shell.openExternal(url) },
    now: () => clock.now()
  })
  const customerImports = new CustomerImportService({
    db,
    customers: customerRepository,
    ledger: customerLedgerRepository,
    creditSettings: creditSettingsRepository,
    audit,
    clock,
    currency: () => storeRepository.get()?.currency ?? DEFAULT_CURRENCY,
    timeZone: () => storeRepository.get()?.timeZone ?? 'Asia/Kolkata'
  })
  const returnReasonRepository = new ReturnReasonRepository(db, clock)
  const returns = new ReturnService({
    db,
    reasons: returnReasonRepository,
    returns: new ReturnRepository(db, clock, paymentsRepository),
    policy: new ReturnPolicyRepository(db, clock),
    noInvoice: new NoInvoiceReturnRepository(db, clock),
    payments: paymentsRepository,
    store: storeRepository,
    audit,
    printing,
    clock,
    serials,
    packs: packLinks
  })
  const exchanges = new ExchangeService({
    db,
    exchanges: new ExchangeRepository(db, clock),
    returns,
    sales,
    payments: paymentsRepository,
    store: storeRepository,
    audit
  })
  const returnReasons = new ReturnReasonService({ db, reasons: returnReasonRepository, audit })
  const margins = new MarginGuard({
    policy: () => {
      const settings = pricing.getSettings()
      return {
        minMarginBp: settings.minMarginBp,
        pricesIncludeTax: settings.pricesIncludeTax && settings.regime !== 'none'
      }
    },
    currency: priceListCurrency
  })
  const priceLists = new PriceListService({
    db,
    lists: priceListRepository,
    customers: customerRepository,
    margins,
    audit,
    currency: priceListCurrency,
    today: () => priceResolver.today()
  })
  const priceListImports = new PriceListImportService({
    db,
    lists: priceListRepository,
    margins,
    audit,
    currency: priceListCurrency
  })
  const offers = new OfferService({
    db,
    offers: offerRepository,
    margins,
    audit,
    currency: priceListCurrency,
    today: () => priceResolver.today()
  })
  const deviceReports = new DeviceReportService({
    reports: new SerialReportRepository(db, clock),
    modules,
    store: storeRepository,
    clock
  })
  const warrantyClaims = new WarrantyClaimService({
    db,
    claims: new WarrantyClaimRepository(db, clock),
    serials: serialRepository,
    modules,
    audit,
    store: storeRepository,
    clock,
    printing
  })
  const reports = new ReportService({
    reports: new ReportRepository(db, clock),
    store: storeRepository,
    audit,
    clock,
    devices: deviceReports,
    documents,
    pages: {
      savePdf: async (html, name) =>
        (await printing.printA4Html(html, { pdf: true, name })).savedTo ?? null
    },
    files: createElectronFileSaver()
  })
  return {
    audit,
    auth,
    users,
    auditLog,
    store,
    modules,
    catalog,
    products,
    packLinks,
    imports,
    customerImports,
    backups,
    pricing,
    inventory,
    serials,
    serialStock,
    deviceReports,
    warrantyClaims,
    payments,
    sales,
    documents,
    share,
    printing,
    suppliers,
    purchases,
    supplierAccounts,
    supplierReturns,
    expenses,
    customers,
    credit,
    returns,
    exchanges,
    returnReasons,
    priceLists,
    priceListImports,
    offers,
    priceResolver,
    reports
  }
}

function startupFailureMessage(error: unknown): string {
  if (error instanceof DatabaseTooNewError) {
    return 'This store data was saved by a newer version of StorePro. Install the latest version to open it.'
  }
  if (error instanceof DatabaseIntegrityError) {
    return (
      'StorePro found a problem with its data file and stopped to protect it. ' +
      'Please contact support; do not delete any files in the StorePro folder.'
    )
  }
  return 'StorePro failed to start. Details were saved to the log file.'
}

function getAppInfo(): AppInfo {
  return {
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    isPackaged: app.isPackaged,
    versions: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    }
  }
}
