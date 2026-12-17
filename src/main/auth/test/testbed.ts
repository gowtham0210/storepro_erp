import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_CURRENCY, type CurrencyFormat } from '@shared/money'
import { BackupRepository } from '../../backup/backupRepository'
import { BackupService } from '../../backup/backupService'
import { CatalogRepository } from '../../catalog/catalogRepository'
import { CatalogService } from '../../catalog/catalogService'
import { PackLinkRepository } from '../../catalog/packLinkRepository'
import { PackLinkService } from '../../catalog/packLinkService'
import { ProductImportService } from '../../catalog/productImportService'
import { ProductRepository } from '../../catalog/productRepository'
import { ProductService } from '../../catalog/productService'
import { TaxClassRepository } from '../../catalog/taxClassRepository'
import type { Database } from '../../db/database'
import { CustomerRepository } from '../../customers/customerRepository'
import { CreditLimits } from '../../credit/creditLimits'
import { CreditService } from '../../credit/creditService'
import { CreditSettingsRepository } from '../../credit/creditSettingsRepository'
import { CustomerLedgerRepository } from '../../credit/customerLedgerRepository'
import { CustomerImportService } from '../../customers/customerImportService'
import { CustomerService } from '../../customers/customerService'
import { ExpenseRepository } from '../../expenses/expenseRepository'
import { ExpenseService } from '../../expenses/expenseService'
import { SerialRepository } from '../../electronics/serialRepository'
import { SerialService } from '../../electronics/serialService'
import { SerialReportRepository } from '../../electronics/serialReportRepository'
import { DeviceReportService } from '../../electronics/serialReportService'
import { WarrantyClaimRepository } from '../../electronics/warrantyClaimRepository'
import { SalesDocumentRepository } from '../../documents/salesDocumentRepository'
import { SalesDocumentService } from '../../documents/salesDocumentService'
import { ShareService } from '../../share/shareService'
import { WarrantyClaimService } from '../../electronics/warrantyClaimService'
import { SerialStockService } from '../../electronics/serialStockService'
import { InventoryRepository } from '../../inventory/inventoryRepository'
import { InventoryService } from '../../inventory/inventoryService'
import { PaymentRepository } from '../../payments/paymentRepository'
import { PaymentService } from '../../payments/paymentService'
import { PricingService } from '../../pricing/pricingService'
import { PrinterRepository } from '../../printing/printerRepository'
import { PrintingService } from '../../printing/printingService'
import { PurchaseRepository } from '../../purchasing/purchaseRepository'
import { PurchaseService } from '../../purchasing/purchaseService'
import { SupplierRepository } from '../../purchasing/supplierRepository'
import { SupplierAccountService } from '../../purchasing/supplierAccountService'
import { SupplierReturnRepository } from '../../purchasing/supplierReturnRepository'
import { SupplierReturnService } from '../../purchasing/supplierReturnService'
import { SupplierLedgerRepository } from '../../purchasing/supplierLedgerRepository'
import { SupplierService } from '../../purchasing/supplierService'
import { ReportRepository } from '../../reports/reportRepository'
import { ReportService } from '../../reports/reportService'
import { NoInvoiceReturnRepository } from '../../returns/noInvoiceReturnRepository'
import { ReturnPolicyRepository } from '../../returns/returnPolicyRepository'
import { ReturnRepository } from '../../returns/returnRepository'
import { ExchangeRepository } from '../../returns/exchangeRepository'
import { ExchangeService } from '../../returns/exchangeService'
import { MarginGuard } from '../../pricing/marginGuard'
import { OfferRepository } from '../../pricing/offerRepository'
import { OfferService } from '../../pricing/offerService'
import { PriceListImportService } from '../../pricing/priceListImportService'
import { PriceListRepository } from '../../pricing/priceListRepository'
import { PriceListService } from '../../pricing/priceListService'
import { PriceResolver } from '../../pricing/priceResolver'
import { ReturnReasonRepository } from '../../returns/returnReasonRepository'
import { ReturnReasonService } from '../../returns/returnReasonService'
import { ReturnService } from '../../returns/returnService'
import { SalesRepository } from '../../sales/salesRepository'
import { SalesService } from '../../sales/salesService'
import { AuditLog } from '../../audit/auditLog'
import { AuditLogReader } from '../../audit/auditLogReader'
import { AuditLogService } from '../../audit/auditLogService'
import { LICENCE_PUBLIC_KEY } from '../../licence/licenceConfig'
import { createTestLogger } from '../../test/helpers'
import { ModuleRepository } from '../../modules/moduleRepository'
import { ModuleService } from '../../modules/moduleService'
import { StoreRepository } from '../../store/storeRepository'
import { StoreService } from '../../store/storeService'
import { UserRepository } from '../../users/userRepository'
import { UserService } from '../../users/userService'
import type { Actor } from '../access'
import { AuthService } from '../authService'
import { LoginThrottle } from '../loginThrottle'
import { RecoveryKeyRepository } from '../recoveryKeyRepository'
import { OverrideGrants } from '../overrideGrants'
import { PasswordHasher } from '../passwords'
import { RoleRepository } from '../roleRepository'

/** Cheap scrypt parameters for tests; production uses DEFAULT_PARAMS (ln=17). */
export const TEST_HASH_PARAMS = { ln: 10, r: 8, p: 1 }

export interface Testbed {
  /** The database the services run on, for tests that need to read or change it. */
  db: Database
  auth: AuthService
  userService: UserService
  users: UserRepository
  roles: RoleRepository
  overrides: OverrideGrants
  throttle: LoginThrottle
  hasher: PasswordHasher
  clock: { time: number; now(): number }
  auditLog: AuditLog
  auditLogService: AuditLogService
  storeService: StoreService
  stores: StoreRepository
  moduleService: ModuleService
  taxClasses: TaxClassRepository
  catalog: CatalogRepository
  products: ProductRepository
  packLinks: PackLinkRepository
  catalogService: CatalogService
  productService: ProductService
  packLinkService: PackLinkService
  productImportService: ProductImportService
  customerImportService: CustomerImportService
  backupRepository: BackupRepository
  backupService: BackupService
  pricingService: PricingService
  inventory: InventoryRepository
  inventoryService: InventoryService
  serialService: SerialService
  serialStockService: SerialStockService
  deviceReportService: DeviceReportService
  warrantyClaimService: WarrantyClaimService
  payments: PaymentRepository
  paymentService: PaymentService
  sales: SalesRepository
  salesService: SalesService
  documentService: SalesDocumentService
  shareService: ShareService
  /** The links the share service opened: WhatsApp and mail windows. */
  openedLinks: string[]
  printers: PrinterRepository
  printingService: PrintingService
  supplierRepository: SupplierRepository
  supplierService: SupplierService
  supplierAccountService: SupplierAccountService
  supplierReturnService: SupplierReturnService
  purchaseRepository: PurchaseRepository
  purchaseService: PurchaseService
  expenseRepository: ExpenseRepository
  expenseService: ExpenseService
  customerRepository: CustomerRepository
  customerService: CustomerService
  creditService: CreditService
  returnRepository: ReturnRepository
  returnService: ReturnService
  exchangeService: ExchangeService
  returnReasonService: ReturnReasonService
  priceListRepository: PriceListRepository
  priceResolver: PriceResolver
  priceListService: PriceListService
  priceListImportService: PriceListImportService
  offerService: OfferService
  reportService: ReportService
  /** Files an export "saved", in order. Set `cancelNextSave` to close the save dialog. */
  savedFiles: { suggestedName: string; fileName: string; content: string; bytes?: Uint8Array }[]
  fileDialog: { cancelNextSave: boolean }
  /** The signed-in user as the service host resolves them for a request. */
  actor(): Actor
  audit: () => {
    action: string
    user_id: number | null
    approved_by_user_id: number | null
    entity_id: number | null
    details: string | null
  }[]
}

export interface TestbedOptions {
  machineCode?: string | undefined
  helpCodePublicKey?: string | undefined
}

const DEFAULT_MACHINE_CODE = 'TEST-MACH-INE0-0000'

export function createTestbed(
  db: Database,
  hashParams = TEST_HASH_PARAMS,
  options: TestbedOptions = {}
): Testbed {
  const clock = { time: Date.UTC(2026, 9, 19, 4, 30), now: () => clock.time }
  const audit = new AuditLog(db, clock)
  const users = new UserRepository(db, clock)
  const roles = new RoleRepository(db, clock)
  const overrides = new OverrideGrants(clock)
  const hasher = new PasswordHasher(hashParams)
  const throttle = new LoginThrottle(db, clock)
  const auth = new AuthService({
    db,
    users,
    roles,
    overrides,
    hasher,
    throttle,
    recovery: new RecoveryKeyRepository(db, clock),
    audit,
    logger: createTestLogger(),
    machineCode: () => options.machineCode ?? DEFAULT_MACHINE_CODE,
    helpCodePublicKey: options.helpCodePublicKey ?? LICENCE_PUBLIC_KEY,
    clock
  })
  const userService = new UserService({ db, users, roles, hasher, throttle, audit })
  const stores = new StoreRepository(db, clock)
  const taxClasses = new TaxClassRepository(db, clock)
  const storeService = new StoreService({ db, store: stores, taxClasses, auth, audit })
  const catalog = new CatalogRepository(db, clock)
  const products = new ProductRepository(db, clock)
  const packLinks = new PackLinkRepository(db, clock)
  const inventory = new InventoryRepository(db, clock)
  const payments = new PaymentRepository(db, clock)
  const sales = new SalesRepository(db, clock, payments)
  const printers = new PrinterRepository(db, clock)
  const moduleService = new ModuleService({ db, modules: new ModuleRepository(db, clock), audit })
  const pricingService = new PricingService({ db, store: stores, taxClasses, audit })
  const serialRepository = new SerialRepository(db, clock)
  const serialService = new SerialService({
    db,
    serials: serialRepository,
    modules: moduleService,
    audit,
    store: stores,
    clock,
    hasPackLinks: (productId) => packLinks.forProduct(productId).length > 0
  })
  const packLinkService = new PackLinkService({
    db,
    links: packLinks,
    products,
    catalog,
    inventory,
    audit,
    currency: () => stores.get()?.currency ?? DEFAULT_CURRENCY,
    tracksSerials: (productId) => serialService.tracksSerials(productId)
  })
  const inventoryService = new InventoryService({
    db,
    inventory,
    store: stores,
    audit,
    serials: serialService
  })
  const deviceReportService = new DeviceReportService({
    reports: new SerialReportRepository(db, clock),
    modules: moduleService,
    store: stores,
    clock
  })
  const serialStockService = new SerialStockService({
    db,
    serials: serialRepository,
    serialService,
    inventory: inventoryService,
    modules: moduleService
  })
  const paymentService = new PaymentService({ db, payments, audit })
  const customerRepository = new CustomerRepository(db, clock)
  const creditSettingsRepository = new CreditSettingsRepository(db, clock)
  const customerLedgerRepository = new CustomerLedgerRepository(db, clock)
  const creditLimits = new CreditLimits({
    customers: customerRepository,
    settings: creditSettingsRepository,
    ledger: customerLedgerRepository
  })
  const priceListRepository = new PriceListRepository(db, clock)
  const priceListCurrency = (): CurrencyFormat => stores.get()?.currency ?? DEFAULT_CURRENCY
  const offerRepository = new OfferRepository(db, clock)
  const margins = new MarginGuard({
    policy: () => {
      const settings = pricingService.getSettings()
      return {
        minMarginBp: settings.minMarginBp,
        pricesIncludeTax: settings.pricesIncludeTax && settings.regime !== 'none'
      }
    },
    currency: priceListCurrency
  })
  const priceResolver = new PriceResolver({
    lists: priceListRepository,
    offers: offerRepository,
    clock,
    timeZone: () => stores.get()?.timeZone ?? 'Asia/Kolkata'
  })
  const salesService = new SalesService({
    db,
    sales,
    payments: paymentService,
    pricing: pricingService,
    prices: priceResolver,
    inventory: inventoryService,
    store: stores,
    audit,
    creditLimits,
    serials: serialService,
    packs: packLinkService
  })
  const printingService = new PrintingService({
    db,
    printers,
    sales,
    customers: customerRepository,
    returnPolicy: new ReturnPolicyRepository(db, clock),
    exchanges: new ExchangeRepository(db, clock),
    returns: new ReturnRepository(db, clock, payments),
    noInvoiceReturns: new NoInvoiceReturnRepository(db, clock),
    serials: serialService,
    products,
    store: stores,
    modules: moduleService,
    audit
  })
  const documentService = new SalesDocumentService({
    db,
    documents: new SalesDocumentRepository(db, clock),
    sales: salesService,
    inventory: inventoryService,
    tracksSerials: (variantId) => serialRepository.variantInfo(variantId)?.tracksSerials === true,
    printing: printingService,
    customers: customerRepository,
    store: stores,
    audit,
    clock,
    packs: packLinkService
  })
  salesService.bindDocuments(documentService)
  const warrantyClaimService = new WarrantyClaimService({
    db,
    claims: new WarrantyClaimRepository(db, clock),
    serials: serialRepository,
    modules: moduleService,
    audit,
    store: stores,
    clock,
    printing: printingService
  })
  const supplierRepository = new SupplierRepository(db, clock)
  const purchaseRepository = new PurchaseRepository(db, clock)
  const expenseRepository = new ExpenseRepository(db, clock)
  const returnRepository = new ReturnRepository(db, clock, payments)
  const returnReasons = new ReturnReasonRepository(db, clock)
  const returnService = new ReturnService({
    db,
    reasons: returnReasons,
    returns: returnRepository,
    policy: new ReturnPolicyRepository(db, clock),
    noInvoice: new NoInvoiceReturnRepository(db, clock),
    payments,
    store: stores,
    audit,
    printing: printingService,
    clock,
    serials: serialService,
    packs: packLinkService
  })
  const exchangeService = new ExchangeService({
    db,
    exchanges: new ExchangeRepository(db, clock),
    returns: returnService,
    sales: salesService,
    payments,
    store: stores,
    audit
  })
  const creditService = new CreditService({
    db,
    customers: customerRepository,
    settings: creditSettingsRepository,
    ledger: customerLedgerRepository,
    limits: creditLimits,
    payments,
    printing: printingService,
    store: stores,
    audit,
    clock,
    devices: {
      forCustomer: (actor, customerId) => serialService.customerDevices(actor, customerId)
    }
  })
  documentService.bindCredit(creditService)
  const openedLinks: string[] = []
  const shareService = new ShareService({
    db,
    store: stores,
    customers: customerRepository,
    sales: salesService,
    documents: documentService,
    creditLimits,
    audit,
    adapter: {
      openExternal: async (url) => {
        openedLinks.push(url)
      }
    },
    now: () => clock.now()
  })
  const savedFiles: Testbed['savedFiles'] = []
  const fileDialog = { cancelNextSave: false }
  const backupRepository = new BackupRepository(db, clock)
  return {
    savedFiles,
    fileDialog,
    reportService: new ReportService({
      reports: new ReportRepository(db, clock),
      store: stores,
      audit,
      clock,
      devices: deviceReportService,
      documents: documentService,
      pages: {
        async savePdf(html, name) {
          if (fileDialog.cancelNextSave) {
            fileDialog.cancelNextSave = false
            return null
          }
          savedFiles.push({ suggestedName: `${name}.pdf`, fileName: `${name}.pdf`, content: html })
          return `/tmp/${name}.pdf`
        }
      },
      files: {
        async saveText(suggestedName, content) {
          if (fileDialog.cancelNextSave) {
            fileDialog.cancelNextSave = false
            return null
          }
          savedFiles.push({ suggestedName, fileName: suggestedName, content })
          return { fileName: suggestedName }
        },
        async saveBinary(suggestedName, content) {
          if (fileDialog.cancelNextSave) {
            fileDialog.cancelNextSave = false
            return null
          }
          savedFiles.push({
            suggestedName,
            fileName: suggestedName,
            content: '',
            bytes: content
          })
          return { fileName: suggestedName }
        }
      }
    }),
    backupRepository,
    backupService: new BackupService({
      db,
      backups: backupRepository,
      store: stores,
      audit,
      clock,
      logger: createTestLogger(),
      defaultBackupDir: join(tmpdir(), 'storepro-test-backups'),
      appVersion: '1.0.0'
    }),
    productImportService: new ProductImportService({
      db,
      products,
      catalog,
      taxClasses,
      audit,
      currency: () => stores.get()?.currency ?? DEFAULT_CURRENCY
    }),
    returnRepository,
    returnService,
    exchangeService,
    returnReasonService: new ReturnReasonService({ db, reasons: returnReasons, audit }),
    priceListRepository,
    priceResolver,
    priceListService: new PriceListService({
      db,
      lists: priceListRepository,
      customers: customerRepository,
      margins,
      audit,
      currency: priceListCurrency,
      today: () => priceResolver.today()
    }),
    priceListImportService: new PriceListImportService({
      db,
      lists: priceListRepository,
      margins,
      audit,
      currency: priceListCurrency
    }),
    offerService: new OfferService({
      db,
      offers: offerRepository,
      margins,
      audit,
      currency: priceListCurrency,
      today: () => priceResolver.today()
    }),
    customerRepository,
    customerService: new CustomerService({
      db,
      customers: customerRepository,
      audit,
      creditSettings: creditSettingsRepository,
      clock,
      timeZone: () => stores.get()?.timeZone ?? 'Asia/Kolkata',
      chargesGst: () => pricingService.rules().regime === 'gst'
    }),
    customerImportService: new CustomerImportService({
      db,
      customers: customerRepository,
      ledger: customerLedgerRepository,
      creditSettings: creditSettingsRepository,
      audit,
      clock,
      currency: () => stores.get()?.currency ?? DEFAULT_CURRENCY,
      timeZone: () => stores.get()?.timeZone ?? 'Asia/Kolkata'
    }),
    creditService,
    expenseRepository,
    expenseService: new ExpenseService({
      db,
      expenses: expenseRepository,
      payments,
      audit,
      currency: () => stores.get()?.currency ?? DEFAULT_CURRENCY
    }),
    supplierRepository,
    supplierService: new SupplierService({
      db,
      suppliers: supplierRepository,
      audit,
      timeZone: () => stores.get()?.timeZone ?? 'Asia/Kolkata',
      clock,
      chargesGst: () => pricingService.rules().regime === 'gst'
    }),
    supplierAccountService: new SupplierAccountService({
      db,
      suppliers: supplierRepository,
      ledger: new SupplierLedgerRepository(db, clock),
      store: stores,
      audit,
      clock,
      printing: printingService
    }),
    supplierReturnService: new SupplierReturnService({
      db,
      suppliers: supplierRepository,
      ledger: new SupplierLedgerRepository(db, clock),
      returns: new SupplierReturnRepository(db, clock),
      store: stores,
      audit,
      clock,
      serials: serialService,
      packs: packLinkService
    }),
    purchaseRepository,
    purchaseService: new PurchaseService({
      db,
      purchases: purchaseRepository,
      suppliers: supplierRepository,
      audit,
      currency: () => stores.get()?.currency ?? DEFAULT_CURRENCY,
      timeZone: () => stores.get()?.timeZone ?? 'Asia/Kolkata',
      clock,
      serials: serialService,
      packCosts: packLinkService
    }),
    taxClasses,
    catalog,
    products,
    packLinks,
    inventory,
    payments,
    sales,
    printers,
    catalogService: new CatalogService({ db, catalog, taxClasses, audit }),
    pricingService,
    inventoryService,
    serialService,
    serialStockService,
    deviceReportService,
    warrantyClaimService,
    paymentService,
    salesService,
    documentService,
    shareService,
    openedLinks,
    printingService,
    productService: new ProductService({
      db,
      products,
      catalog,
      taxClasses,
      audit,
      currency: () => stores.get()?.currency ?? DEFAULT_CURRENCY,
      tracksSerials: (productId) => serialService.tracksSerials(productId),
      packLinks,
      packCosts: packLinkService,
      weighBarcodeConfig: () =>
        moduleService.isEnabled('grocery')
          ? printers.getWeighBarcodeSettings()
          : { enabled: false, weightPrefix: '20', pricePrefix: '21' }
    }),
    packLinkService,
    auth,
    userService,
    users,
    roles,
    overrides,
    throttle,
    hasher,
    clock,
    db,
    auditLog: audit,
    auditLogService: new AuditLogService(new AuditLogReader(db, clock)),
    storeService,
    stores,
    moduleService,
    actor: () => {
      const actor = auth.authorize('signed-in')
      if (!actor) throw new Error('authorize returned no actor')
      return actor
    },
    audit: () =>
      db.all(
        `SELECT action, user_id, approved_by_user_id, entity_id, details
         FROM audit_logs ORDER BY audit_log_id`
      )
  }
}

export const OWNER = { username: 'owner', displayName: 'Ravi Kumar', password: 'counter-top-42' }
