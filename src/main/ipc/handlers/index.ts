import type { AuditLogService } from '../../audit/auditLogService'
import type { AuthService } from '../../auth/authService'
import type { BackupService } from '../../backup/backupService'
import type { CatalogService } from '../../catalog/catalogService'
import type { PackLinkService } from '../../catalog/packLinkService'
import type { ProductImportService } from '../../catalog/productImportService'
import type { ProductService } from '../../catalog/productService'
import type { CustomerService } from '../../customers/customerService'
import type { ExpenseService } from '../../expenses/expenseService'
import type { SerialService } from '../../electronics/serialService'
import type { DeviceReportService } from '../../electronics/serialReportService'
import type { WarrantyClaimService } from '../../electronics/warrantyClaimService'
import type { SerialStockService } from '../../electronics/serialStockService'
import type { InventoryService } from '../../inventory/inventoryService'
import type { PaymentService } from '../../payments/paymentService'
import type { PricingService } from '../../pricing/pricingService'
import type { PrintingService } from '../../printing/printingService'
import type { PurchaseService } from '../../purchasing/purchaseService'
import type { SupplierService } from '../../purchasing/supplierService'
import type { ReportService } from '../../reports/reportService'
import type { ExchangeService } from '../../returns/exchangeService'
import type { OfferService } from '../../pricing/offerService'
import type { PriceListImportService } from '../../pricing/priceListImportService'
import type { PriceListService } from '../../pricing/priceListService'
import type { PriceResolver } from '../../pricing/priceResolver'
import type { ReturnReasonService } from '../../returns/returnReasonService'
import type { ReturnService } from '../../returns/returnService'
import type { SalesDocumentService } from '../../documents/salesDocumentService'
import type { ShareService } from '../../share/shareService'
import type { SalesService } from '../../sales/salesService'
import type { ConnectivityMonitor } from '../../connectivity/connectivityMonitor'
import type { LicenceService } from '../../licence/licenceService'
import type { ModuleService } from '../../modules/moduleService'
import type { StoreService } from '../../store/storeService'
import type { Logger } from '../../logging/logger'
import type { UserService } from '../../users/userService'
import type { HandlerMap } from '../serviceHost'
import { createAppHandlers, type AppHandlerDeps } from './app'
import { createAuditHandlers } from './audit'
import { createAuthHandlers } from './auth'
import { createBackupHandlers } from './backup'
import { createCatalogHandlers } from './catalog'
import { createConnectivityHandlers } from './connectivity'
import { createCreditHandlers } from './credit'
import { createCustomerHandlers } from './customers'
import type { CreditService } from '../../credit/creditService'
import { createDocumentHandlers } from './documents'
import { createShareHandlers } from './share'
import { createElectronicsHandlers } from './electronics'
import { createExpenseHandlers } from './expenses'
import { createImportHandlers } from './import'
import type { CustomerImportService } from '../../customers/customerImportService'
import { createInventoryHandlers } from './inventory'
import { createLicenceHandlers } from './licence'
import { createLogHandlers } from './log'
import { createModuleHandlers } from './modules'
import { createPricingHandlers } from './pricing'
import { createPrintingHandlers } from './printing'
import type { SupplierAccountService } from '../../purchasing/supplierAccountService'
import type { SupplierReturnService } from '../../purchasing/supplierReturnService'
import { createPurchasingHandlers } from './purchasing'
import { createReportHandlers } from './reports'
import { createExchangeHandlers } from './exchanges'
import { createOfferHandlers } from './offers'
import { createPriceListHandlers } from './priceLists'
import type { SampleShopService } from '../../demo/sampleShopService'
import { createSampleHandlers } from './sample'
import { createReturnReasonHandlers } from './returnReasons'
import { createReturnHandlers } from './returns'
import { createSalesHandlers } from './sales'
import { createStoreHandlers } from './store'
import { createUpdateHandlers } from './update'
import type { UpdateService } from '../../updates/updateService'
import { createUserHandlers } from './users'

export interface HandlerDeps extends AppHandlerDeps {
  logger: Logger
  licence: LicenceService
  updates: UpdateService
  auth: AuthService
  users: UserService
  auditLog: AuditLogService
  store: StoreService
  modules: ModuleService
  connectivity: ConnectivityMonitor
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
  sample: SampleShopService
}

export function createHandlers(deps: HandlerDeps): HandlerMap {
  const handlers: HandlerMap = {
    ...createAppHandlers(deps),
    ...createLicenceHandlers(deps.licence),
    ...createUpdateHandlers(deps.updates, deps.backups),
    ...createLogHandlers(deps.logger.child('renderer')),
    ...createAuthHandlers(deps.auth),
    ...createUserHandlers(deps.users),
    ...createAuditHandlers(deps.auditLog),
    ...createStoreHandlers(deps.store),
    ...createModuleHandlers(deps.modules),
    ...createConnectivityHandlers(deps.connectivity),
    ...createCatalogHandlers(deps.catalog, deps.products, deps.packLinks),
    ...createImportHandlers(deps.imports, deps.customerImports),
    ...createBackupHandlers(deps.backups),
    ...createPricingHandlers(deps.pricing),
    ...createInventoryHandlers(deps.inventory),
    ...createElectronicsHandlers(
      deps.serials,
      deps.serialStock,
      deps.deviceReports,
      deps.warrantyClaims
    ),
    ...createSalesHandlers(deps.payments, deps.sales),
    ...createDocumentHandlers(deps.documents),
    ...createShareHandlers(deps.share),
    ...createPrintingHandlers(deps.printing),
    ...createPurchasingHandlers(
      deps.suppliers,
      deps.purchases,
      deps.supplierAccounts,
      deps.supplierReturns
    ),
    ...createExpenseHandlers(deps.expenses),
    ...createCustomerHandlers(deps.customers),
    ...createCreditHandlers(deps.credit),
    ...createReturnHandlers(deps.returns),
    ...createExchangeHandlers(deps.exchanges),
    ...createReturnReasonHandlers(deps.returnReasons),
    ...createPriceListHandlers(deps.priceLists, deps.priceListImports, deps.priceResolver),
    ...createOfferHandlers(deps.offers),
    ...createReportHandlers(deps.reports),
    ...createSampleHandlers(deps.sample)
  }
  // The sample shop fills itself in through these same handlers.
  deps.sample.bind(handlers)
  return handlers
}
