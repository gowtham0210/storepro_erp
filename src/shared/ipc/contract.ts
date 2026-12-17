/* eslint-disable @typescript-eslint/no-invalid-void-type -- `void` marks channels without input or output. */

/**
 * The typed IPC contract between the renderer and the main process.
 *
 * Every renderer → main call is declared here once. The preload bridge only
 * forwards channels listed in `IPC_CHANNELS`, and the main process must
 * register a handler (with an input schema) for every channel, which the
 * compiler enforces through `HandlerMap` in `src/main/ipc/serviceHost.ts`.
 *
 * This file must stay free of runtime dependencies: it is bundled into the
 * sandboxed preload script.
 */

import type { Ageing } from '../ageing'
import type { CreditNoteA4Document } from '../creditNoteA4'
import type { InvoiceA4Document } from '../invoiceA4'
import type { InvoiceSeries, InvoiceSeriesInput } from '../invoiceSeries'
import type { LicenceStatus } from '../licence'
import type { LabelContent, LabelFields, LabelSizeId } from '../labelSheet'
import type { UpdateStatus } from '../updates'
import type { ModuleCode } from '../modules'
import type { AppliedOffer, OfferKind } from '../offers'
import type { PaymentKind } from '../payments'
import type { Discount, TaxAmount, TaxRegime, TaxSummaryRow } from '../pricing'
import type { ReturnDisposition, ReturnTaxShare, ReturnWindowStatus } from '../returns'
import type { PermissionCode } from '../permissions'
import type { IpcResult } from './errors'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface AppInfo {
  name: string
  version: string
  platform: string
  arch: string
  isPackaged: boolean
  versions: {
    electron: string
    chrome: string
    node: string
  }
}

export interface StartupStatus {
  /** True when the previous session did not shut down cleanly (crash, power loss, forced kill). */
  recoveredFromUncleanShutdown: boolean
  /** ISO timestamp of when the previous, uncleanly ended session started. */
  previousSessionStartedAt: string | null
}

export interface RendererLogEntry {
  level: LogLevel
  message: string
  context?: Record<string, unknown> | undefined
}

export type RoleCode = 'administrator' | 'manager' | 'cashier' | 'inventory_operator'

/** The signed-in user, as the renderer sees them. Never includes the password hash. */
/** Whether this store is the built-in sample shop, and the sign-in to use if you sign out of it. */
export interface SampleShopStatus {
  isSample: boolean
  username: string | null
  password: string | null
}

export interface SessionUser {
  userId: number
  username: string
  displayName: string
  roleCode: RoleCode
  roleName: string
  /** Set after an administrator reset the password: the user must choose a new one. */
  mustChangePassword: boolean
  /** What the user's role allows, in catalogue order. Shapes the UI only; the main process enforces. */
  permissions: PermissionCode[]
}

export type AuthState =
  /** First run: the store and its first administrator must be set up. */
  | { status: 'setup-required' }
  | { status: 'signed-out' }
  | { status: 'locked'; user: SessionUser }
  | { status: 'signed-in'; user: SessionUser }

export interface Credentials {
  username: string
  password: string
}

export interface NewAdministrator {
  username: string
  displayName: string
  password: string
}

export interface PasswordChange {
  currentPassword: string
  newPassword: string
}

/** Sign-in with a recovery key instead of the forgotten password (FP-03). Signs nobody in. */
export interface RecoveryKeyReset {
  username: string
  recoveryKey: string
  newPassword: string
}

/** Whether this administrator has a recovery key. `available` is false for other roles. */
export interface RecoveryKeyStatus {
  available: boolean
  hasKey: boolean
  createdAt: number | null
}

/** A new recovery key. This is the only time it is ever shown. */
export interface NewRecoveryKey {
  recoveryKey: string
}

/** Request code for an administrator who lost both their password and recovery key. */
export interface HelpRequest {
  username: string
}

export interface HelpRequestCode {
  requestCode: string
}

/** Reset an administrator's password using a one-time help code. Signs nobody in. */
export interface HelpCodeReset {
  username: string
  helpCode: string
  newPassword: string
}

export interface UserSummary {
  userId: number
  username: string
  displayName: string
  roleCode: RoleCode
  roleName: string
  active: boolean
  mustChangePassword: boolean
  lastSignInAt: number | null
  createdAt: number
}

export interface RoleSummary {
  roleCode: RoleCode
  name: string
  permissions: PermissionCode[]
}

/** Another user's credentials, approving one restricted request (M06-05). */
export interface OverrideRequest {
  permission: PermissionCode
  username: string
  password: string
}

export interface OverrideApproval {
  /** Pass as `overrideId` with the request it approves. Single use. */
  overrideId: string
  approvedBy: string
  expiresAt: number
}

export interface NewUser {
  username: string
  displayName: string
  roleCode: RoleCode
  password: string
}

export interface UserUpdate {
  userId: number
  displayName: string
  roleCode: RoleCode
}

/** The store's details as entered in setup or Settings (M03). */
export interface StoreProfileInput {
  name: string
  addressLine1: string
  addressLine2: string | null
  city: string
  /** ISO 3166-2 subdivision code for India ("TN"); free text elsewhere. */
  regionCode: string | null
  postalCode: string | null
  countryCode: string
  phone: string
  email: string | null
  /** GSTIN in India. Null when the store isn't registered for tax. */
  taxRegistrationNumber: string | null
  currencyCode: string
  /** IANA time zone, e.g. "Asia/Kolkata". */
  timeZone: string
  businessTypeCode: string
  pricesIncludeTax: boolean
  allowNegativeStock: boolean
  receiptHeader: string | null
  receiptFooter: string | null
  invoicePrefix: string
}

export interface CurrencyInfo {
  currencyCode: string
  name: string
  symbol: string
  minorUnits: number
}

export interface StoreProfile extends StoreProfileInput {
  currency: CurrencyInfo
  businessTypeName: string
  /** Modules switched on (M04), which decide the screens and features available. */
  enabledModules: ModuleCode[]
  /** When first-run setup finished. */
  setUpAt: number
  updatedAt: number
}

/** Whether the computer is online (M08). */
export interface ConnectivityStatus {
  online: boolean
  /** When it last went online or offline. */
  changedAt: number
  checkedAt: number
}

/** A module and whether it is switched on (M04). */
export interface ModuleState {
  code: ModuleCode
  name: string
  description: string
  availability: 'available' | 'planned'
  plannedFor: string | null
  enabled: boolean
  enabledAt: number | null
  /** Why it can't be switched on or off right now, or null if it can. */
  locked: string | null
}

/** Reference data the setup wizard offers. */
export interface SetupOptions {
  currencies: CurrencyInfo[]
  /** Only grocery/retail is available in the first release (FR-003). */
  businessTypes: { businessTypeCode: string; name: string; available: boolean }[]
}

/** Which audit entries to show (M07-04). Newest first. */
export interface AuditLogFilter {
  /** Done or approved by this user; 'system' for StorePro itself. */
  person?: number | 'system' | undefined
  action?: string | undefined
  /** Epoch ms, inclusive. */
  from?: number | undefined
  /** Epoch ms, exclusive. */
  to?: number | undefined
  /** Entries about this record, e.g. a user's account history. */
  entity?: { type: string; id: number } | undefined
  /** Continue after the last page: only entries older than this id. */
  before?: number | undefined
  limit?: number | undefined
}

export interface AuditPerson {
  userId: number
  displayName: string
  username: string
}

export interface AuditLogEntry {
  id: number
  occurredAt: number
  action: string
  /** Null when StorePro itself recorded the entry. */
  actor: AuditPerson | null
  /** Who approved it, when a manager approval was used. */
  approvedBy: AuditPerson | null
  entity: { type: string; id: number; label: string | null } | null
  details: Record<string, unknown> | null
}

export interface AuditLogPage {
  entries: AuditLogEntry[]
  /** Pass as `before` for the next page; null when there are no older entries. */
  nextBefore: number | null
}

export interface AuditFilterOptions {
  /** Actions that appear in the log. */
  actions: string[]
  /** People who appear in the log. */
  people: AuditPerson[]
}

/** A product category (M09-01). */
export interface CategorySummary {
  categoryId: number
  name: string
  active: boolean
  /** Products filed under it, archived ones included. */
  productCount: number
}

/** A unit of measure (M09-01). */
export interface UnitInfo {
  unitCode: string
  name: string
  /** Sold and counted in fractions (kg: yes, pcs: no). */
  allowsFraction: boolean
  /** Used by an item, so its code and fraction rule can't change. */
  inUse: boolean
}

/** A shop's own product field (such as Brand, Material or Author). */
export interface ProductFieldInfo {
  productFieldId: number
  name: string
  active: boolean
}

/** A tax class: the rate products are taxed at (M09, M10). */
export interface TaxClassSummary {
  taxClassId: number
  name: string
  rateBp: number
  cessRateBp: number
  active: boolean
  productCount: number
}

export type ProductStatusFilter = 'active' | 'archived' | 'all'

export interface ProductListFilter {
  /** Name, SKU or barcode; words match as prefixes. */
  search?: string | undefined
  categoryId?: number | undefined
  status?: ProductStatusFilter | undefined
  /** Items with no non-voided sale in this many days (created before the cutoff). */
  notSoldDays?: number | undefined
  offset?: number | undefined
  limit?: number | undefined
}

/** One sellable item (a product's variant) in the product list. */
export interface ProductListItem {
  variantId: number
  productId: number
  productName: string
  /** Pack size or model, e.g. "1 kg"; null for a product with a single variant. */
  variantName: string | null
  sku: string
  barcodes: string[]
  unitCode: string
  categoryName: string | null
  sellingPriceMinor: number
  mrpMinor: number | null
  tracksInventory: boolean
  /** Null when the product doesn't track stock. */
  onHandMilli: number | null
  /** Present for a linked pack of a product that tracks stock: the smaller pack holding its stock. */
  packStock?: ItemPackStock | undefined
  /** The item and its product are both active. */
  active: boolean
  productActive?: boolean | undefined
  variantActive?: boolean | undefined
  /** Newest non-voided sale timestamp, filled only when `notSoldDays` is given (null: never sold). */
  lastSoldAt?: number | null | undefined
}

export interface ProductListPage {
  items: ProductListItem[]
  /** Items matching the filter, on every page. */
  total: number
}

export interface BulkItemListFilter {
  /** Name, SKU or barcode; words match as prefixes. */
  search?: string | undefined
  categoryId?: number | undefined
  offset?: number | undefined
  limit?: number | undefined
}

/** One active sellable item in the bulk-edit list, without stock. */
export interface BulkItemRow {
  variantId: number
  productId: number
  /** Product and pack size together: "Toor Dal 1 kg". */
  name: string
  sku: string
  unitCode: string
  allowsFraction: boolean
  categoryId: number | null
  categoryName: string | null
  /** Active pack sizes of this product. */
  packSizeCount: number
  sellingPriceMinor: number
  mrpMinor: number | null
  costPriceMinor: number | null
  reorderLevelMilli: number | null
  location: string | null
  tracksInventory: boolean
}

export interface BulkItemListPage {
  items: BulkItemRow[]
  /** Active items matching the filter, on every page. */
  total: number
}

/** Fields that can be changed in bulk for one pack size; omitted keys stay as they are. */
export interface BulkItemChange {
  variantId: number
  sellingPriceMinor?: number | undefined
  mrpMinor?: number | null | undefined
  costPriceMinor?: number | null | undefined
  reorderLevelMilli?: number | null | undefined
  location?: string | null | undefined
  categoryId?: number | null | undefined
}

export interface PackLinkInfo {
  stockVariantId: number
  factorMilli: number
}

export interface LinkPackInput {
  variantId: number
  stockVariantId: number
  factorMilli: number
}

export interface VariantDetail {
  variantId: number
  variantName: string | null
  sku: string
  unitCode: string
  sellingPriceMinor: number
  mrpMinor: number | null
  costPriceMinor: number | null
  reorderLevelMilli: number | null
  location?: string | null | undefined
  barcodes: string[]
  active: boolean
  onHandMilli: number | null
  /** Sold, bought, counted or adjusted: its unit can no longer change. */
  hasHistory: boolean
  /** Larger pack linked to a smaller pack that holds its stock. */
  packLink?: PackLinkInfo | null | undefined
}

export interface ProductDetail {
  productId: number
  name: string
  categoryId: number | null
  taxClassId: number
  hsnCode: string | null
  tracksInventory: boolean
  /** M16-08: false for a product that can't be taken back from a customer. */
  returnable: boolean
  active: boolean
  createdAt: number
  updatedAt: number
  variants: VariantDetail[]
  /** Active custom fields that have a value, in field order. */
  customValues?: { productFieldId: number; name: string; value: string }[] | undefined
}

/** What applies to every pack size of a product. */
export interface ProductInput {
  name: string
  categoryId: number | null
  taxClassId: number
  /** HSN code for GST invoices: 4 to 8 digits. */
  hsnCode: string | null
  tracksInventory: boolean
  /** M16-08: false for a product that can't be returned. Left out: a new product is returnable, an edit keeps what it had. */
  returnable?: boolean | undefined
  /**
   * The shop's own fields; left out, an edit keeps them; a listed field with null or '' is cleared;
   * a field not listed is kept.
   */
  customValues?: { productFieldId: number; value: string | null }[] | undefined
}

/** M25-03: what a product says about serial numbers (Electronics module). */
export interface SerialSettings {
  productId: number
  tracksSerials: boolean
  /** Whole months; 0 means no warranty. */
  warrantyMonths: number
  /** Why tracking cannot be switched on now, in words for the screen; null when it can. */
  cannotEnableReason: string | null
  /** True when only stock on hand is in the way: the Enable serial tracking flow applies. */
  needsEnableFlow: boolean
}

export interface SetSerialTracking {
  productId: number
  tracksSerials: boolean
  warrantyMonths: number
}

/** One pack size: what is priced, scanned, sold and counted. */
export interface VariantInput {
  variantName: string | null
  /** Left empty, StorePro assigns one (ITEM-00042). */
  sku: string | null
  unitCode: string
  sellingPriceMinor: number
  mrpMinor: number | null
  costPriceMinor: number | null
  /** Low-stock threshold (M14-05); null for none. */
  reorderLevelMilli: number | null
  /**
   * Where it is kept in the shop, e.g. "Rack A3"; left out: a new pack size has none, an edit
   * keeps what it had.
   */
  location?: string | null | undefined
  barcodes: string[]
}

export interface NewProduct extends ProductInput {
  variants: VariantInput[]
}

export interface ProductUpdate extends ProductInput {
  productId: number
}

export interface VariantUpdate extends VariantInput {
  variantId: number
}

/** Stock held on the smaller pack for a linked larger pack (Task 3.6). */
export interface ItemPackStock {
  stockVariantId: number
  /** Smaller pack's variant name, or its product name when it has none. */
  stockName: string
  stockUnitCode: string
  factorMilli: number
  stockOnHandMilli: number
  stockReorderLevelMilli: number | null
}

/** An item found by barcode or search, with what billing needs (M09-07). */
export interface ItemLookup {
  variantId: number
  productId: number
  /** Product and pack size together: "Toor Dal 1 kg". */
  name: string
  sku: string
  unitCode: string
  allowsFraction: boolean
  sellingPriceMinor: number
  mrpMinor: number | null
  taxClassId: number
  tracksInventory: boolean
  onHandMilli: number | null
  /** Low-stock level; null: none set. */
  reorderLevelMilli?: number | null | undefined
  /** Present when resolved from a variable-weight or embedded-price scale barcode (M24-02). */
  scannedQuantityMilli?: number | undefined
  /** Present for a linked pack of a product that tracks stock: the smaller pack holding its stock. */
  packStock?: ItemPackStock | undefined
}

/** Store-wide pricing rules an administrator sets (M10-04, M10-05). */
export interface PricingPolicy {
  /** The payable amount is rounded to a multiple of this; 1 = not rounded. */
  roundingMinor: number
  /** The most discount on a bill, as a share of its gross amount, without an override. */
  maxDiscountBp: number
  /** M10-15: warn when a price leaves less than this share of itself over the cost. */
  minMarginBp: number
}

/** What billing needs to price a bill: the policy plus how the store charges tax. */
export interface PricingSettings extends PricingPolicy {
  regime: TaxRegime
  pricesIncludeTax: boolean
}

export interface TaxClassInput {
  name: string
  rateBp: number
  cessRateBp: number
}

export type AdjustmentReasonCode =
  'opening_stock' | 'count_correction' | 'damage' | 'expiry' | 'theft_loss' | 'other'

export interface AdjustmentReason {
  adjustmentReasonCode: AdjustmentReasonCode
  name: string
}

export type StockLevelFilter = 'all' | 'low' | 'out'

export interface StockListFilter {
  search?: string | undefined
  categoryId?: number | undefined
  level?: StockLevelFilter | undefined
  offset?: number | undefined
  limit?: number | undefined
}

/** An active larger pack linked to a stock-holding item (Task 3.8). */
export interface StockListPack {
  variantId: number
  /** Pack's variant name, or its product name when it has none. */
  name: string
  sku: string
  barcodes: string[]
  unitCode: string
  factorMilli: number
}

/** An inventory-tracked item and its current stock (M14-02, M14-05). */
export interface StockListItem {
  variantId: number
  productId: number
  productName: string
  variantName: string | null
  /** Product and pack size together: "Toor Dal 1 kg". */
  name: string
  sku: string
  barcodes: string[]
  categoryName: string | null
  unitCode: string
  allowsFraction: boolean
  sellingPriceMinor: number
  costPriceMinor: number | null
  onHandMilli: number
  /** Promised to customers on open sale orders and not yet invoiced. It is still on the shelf. */
  reservedMilli: number
  reorderLevelMilli: number | null
  location?: string | null | undefined
  isLowStock: boolean
  /** Active larger packs that draw their stock from this item, largest factor first. */
  packs?: StockListPack[] | undefined
}

export interface StockListPage {
  items: StockListItem[]
  total: number
  /** Active tracked items at or below their low-stock level (or out of stock). */
  lowStockCount: number
  /** Active tracked items with zero or negative stock. */
  outOfStockCount: number
}

export type MovementType =
  | 'sale'
  | 'sale_void'
  | 'sale_return'
  | 'goods_receipt'
  | 'purchase_return'
  | 'purchase_return_void'
  | 'challan'
  | 'challan_cancel'
  | 'adjustment'

export interface MovementListFilter {
  variantId: number
  movementType?: MovementType | undefined
  offset?: number | undefined
  limit?: number | undefined
}

/** Larger pack moved on a line saved with a pack link (Task 3.8). */
export interface MovementPack {
  /** Pack's variant name, or its product name when it has none. */
  name: string
  unitCode: string
  quantityMilli: number
}

/** One entry in an item's stock ledger (M14-07). */
export interface InventoryMovement {
  movementType: MovementType
  occurredAt: number
  variantId: number
  quantityDeltaMilli: number
  balanceAfterMilli: number
  sourceTable: string
  sourceId: number
  documentNumber: string
  reasonCode: AdjustmentReasonCode | null
  reasonName: string | null
  actorName: string | null
  notes: string | null
  /** Present when the movement came from a line saved with a pack link. */
  pack?: MovementPack | undefined
}

export interface MovementListPage {
  variantId: number
  name: string
  sku: string
  unitCode: string
  allowsFraction: boolean
  onHandMilli: number
  reorderLevelMilli: number | null
  items: InventoryMovement[]
  total: number
}

export interface StockAdjustmentLineInput {
  variantId: number
  quantityDeltaMilli: number
}

/**
 * M25-05: the devices behind a stock change of a serial-tracked item. Adding stock gives
 * the new devices (`add`, one per unit); removing stock names the devices that go
 * (`remove`, one serial or IMEI per unit). Items that do not track serials have none.
 */
export interface StockSerialsInput {
  lines: StockSerialsLineInput[]
  /** Needed when an `add` entry has no serial; also needs the `serial.override` permission. */
  placeholderReason?: string | undefined
  /** The person has seen the IMEI check-digit warnings and wants to go on. */
  confirmImeiWarnings?: boolean | undefined
}

export interface StockSerialsLineInput {
  variantId: number
  add?: SerialEntryInput[] | undefined
  remove?: string[] | undefined
}

export interface StockAdjustmentInput {
  reasonCode: AdjustmentReasonCode
  notes: string | null
  items: StockAdjustmentLineInput[]
  /** M25-05: the devices behind the change, for items that track serial numbers. */
  serials?: StockSerialsInput | undefined
}

export interface StockAdjustmentLineDetail {
  variantId: number
  name: string
  sku: string
  unitCode: string
  quantityDeltaMilli: number
  onHandAfterMilli: number
}

export interface StockAdjustmentDetail {
  stockAdjustmentId: number
  adjustmentNumber: string
  reasonCode: AdjustmentReasonCode
  reasonName: string
  adjustedAt: number
  adjustedByName: string
  notes: string | null
  items: StockAdjustmentLineDetail[]
}

export interface StockCountLineInput {
  variantId: number
  countedMilli: number
}

export interface StockCountInput {
  notes: string | null
  items: StockCountLineInput[]
  /** M25-05: the devices behind a correction, for items that track serial numbers. */
  serials?: StockSerialsInput | undefined
}

export interface AdjustmentListFilter {
  reasonCode?: AdjustmentReasonCode | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface AdjustmentListPage {
  items: StockAdjustmentDetail[]
  total: number
}

/** A payment method configured for the store (M12-01). */
export interface PaymentMethodInfo {
  paymentMethodId: number
  methodCode: string
  name: string
  kind: PaymentKind
  sortOrder: number
  active: boolean
  inUse: boolean
}

export interface PaymentMethodCreateInput {
  methodCode: string
  name: string
  kind: PaymentKind
  sortOrder?: number | undefined
}

export interface PaymentMethodUpdateInput {
  paymentMethodId: number
  name: string
  kind: PaymentKind
  sortOrder?: number | undefined
}

export interface CheckoutLineInput {
  /**
   * Phase C: the lines of quotations, orders or challans (of the bill's customer) this bill line puts
   * on the invoice, and how much of each. The quantities add up to no more than the line's.
   */
  documentItems?: { documentItemId: number; quantityMilli: number }[] | undefined
  variantId: number
  quantityMilli: number
  unitPriceMinor: number
  discount?: Discount | null | undefined
  /** M11-15: a note printed under the item on the invoice. */
  note?: string | null | undefined
  /** M25-06: the devices sold on the line, one per unit. Only for items that track serials. */
  serialUnitIds?: number[] | undefined
}

export interface CheckoutPaymentInput {
  paymentMethodId: number
  amountMinor: number
  /** Cash handed over (`>= amountMinor`); null for non-cash methods. */
  tenderedMinor?: number | null | undefined
  /** Payer-side reference such as a UPI transaction ID (recorded, not verified). */
  reference?: string | null | undefined
}

// ---------------------------------------------------------------------------
// Sales documents (Phase C, M31): quotations, sale orders and delivery challans.
// ---------------------------------------------------------------------------

export type SalesDocumentKind = 'estimate' | 'sale_order' | 'delivery_challan'
export type SalesDocumentStatus = 'open' | 'partial' | 'closed' | 'cancelled'

export interface SalesDocumentLineInput {
  variantId: number
  quantityMilli: number
  unitPriceMinor: number
  discount?: Discount | null | undefined
}

export interface SalesDocumentInput {
  kind: SalesDocumentKind
  /** Needed for an order and a challan. An estimate may be for someone who is not a customer yet. */
  customerId?: number | null | undefined
  /** YYYY-MM-DD: how long an estimate holds, or when an order is due. */
  dueOn?: string | null | undefined
  notes?: string | null | undefined
  lines: SalesDocumentLineInput[]
  billDiscount?: Discount | null | undefined
  /** As on a checkout: where the goods are supplied. Left out: decided from the customer. */
  supply?: 'intra' | 'inter' | null | undefined
  shippingAddress?: string | null | undefined
}

export interface SalesDocumentUpdate extends Omit<SalesDocumentInput, 'kind'> {
  salesDocumentId: number
}

export interface SalesDocumentLine {
  /** The id a bill line carries to put this line on an invoice. */
  documentItemId: number
  lineNumber: number
  variantId: number
  description: string
  sku: string
  hsnCode: string | null
  unitCode: string
  quantityMilli: number
  unitPriceMinor: number
  discountMinor: number
  taxableMinor: number
  totalMinor: number
  /** How much of this line has been put on invoices. */
  invoicedMilli: number
  taxes: TaxAmount[]
}

export interface SalesDocumentSummary {
  salesDocumentId: number
  /** Money taken in advance for a sale order and still held (a repayment reversed does not count). */
  advanceMinor: number
  kind: SalesDocumentKind
  documentNumber: string
  status: SalesDocumentStatus
  customerId: number | null
  customerName: string | null
  issuedAt: number
  dueOn: string | null
  grandTotalMinor: number
  createdByName: string
}

export interface SalesDocumentAdvance {
  customerReceiptId: number
  receiptNumber: string
  amountMinor: number
  receivedAt: number
  methodName: string
  reversed: boolean
}

/** An invoice a sales document was put on, and how much of the document is on it. */
export interface SalesDocumentInvoice {
  saleId: number
  invoiceNumber: string
  completedAt: number
  /** Voided: it no longer counts against the document. */
  voided: boolean
  quantityMilli: number
}

/** A sales document an invoice was made from. */
export interface SaleDocumentLink {
  salesDocumentId: number
  kind: SalesDocumentKind
  documentNumber: string
}

export interface SalesDocumentDetail extends SalesDocumentSummary {
  advances: SalesDocumentAdvance[]
  /** The invoices made from it, oldest first. */
  invoices: SalesDocumentInvoice[]
  notes: string | null
  pricesIncludeTax: boolean
  placeOfSupplyCode: string | null
  shippingAddress: string | null
  grossMinor: number
  discountMinor: number
  taxableMinor: number
  taxMinor: number
  roundOffMinor: number
  lines: SalesDocumentLine[]
  taxSummary: TaxSummaryRow[]
  cancelledAt: number | null
  cancelReason: string | null
}

/** Money a customer pays in advance for a sale order. It is kept on their account until an invoice uses it. */
export interface OrderAdvanceInput {
  salesDocumentId: number
  /** From the screen, once per form: a repeated save records the advance only once. */
  requestKey: string
  amountMinor: number
  paymentMethodId: number
  reference: string | null
  note: string | null
}

// ---------------------------------------------------------------------------
// Sharing documents by WhatsApp or email (Phase D, M33).
// ---------------------------------------------------------------------------

export type ShareTypeCode =
  'invoice' | 'estimate' | 'sale_order' | 'delivery_challan' | 'payment_reminder'

/** What to share: an invoice, a quotation, order or challan, or a reminder to a customer. */
export type ShareTarget =
  | { kind: 'invoice'; saleId: number }
  | { kind: 'document'; salesDocumentId: number }
  | { kind: 'reminder'; customerId: number }

/** The message and the customer's contact details, for the share window to show and change. */
export interface SharePreview {
  type: ShareTypeCode
  /** The message, from the template for this kind of document. */
  text: string
  subject: string
  phone: string | null
  email: string | null
  /** The name the PDF is saved under, without ".pdf". Null for a reminder, which has no page. */
  pdfName: string | null
}

export interface ShareOpenInput {
  via: 'whatsapp' | 'email'
  phone?: string | null | undefined
  email?: string | null | undefined
  subject: string
  text: string
  /** What is being shared, for the audit log: "Invoice INV000001". */
  label: string
}

export type MessageTemplates = Record<ShareTypeCode, string>

/** A4-20: terms for each kind of A4 document, the signatory's title and a picture of the signature. */
export interface A4ExtrasSettings {
  terms: {
    invoice: string
    estimate: string
    sale_order: string
    delivery_challan: string
  }
  /** The heading printed on each kind of page instead of the standard one; empty: the standard. */
  titles: {
    invoice: string
    estimate: string
    sale_order: string
    delivery_challan: string
  }
  signatoryTitle: string
  signatureImage: string | null
  upiId: string
}

/** M19-22: one open sale order or delivery challan, for the report. */
export interface OpenDocumentRow {
  salesDocumentId: number
  kind: 'sale_order' | 'delivery_challan'
  documentNumber: string
  customerName: string
  issuedOn: string
  dueOn: string | null
  /** Days past the due date; 0 when it is not late or has no date. */
  daysOverdue: number
  status: 'open' | 'partial'
  totalMinor: number
  /** What is still to invoice, by quantity of all lines and by value of the lines (before tax). */
  pendingLines: number
  advanceMinor: number
}

/** M19-22: what is still to be invoiced, item by item. */
export interface PendingItemRow {
  variantId: number
  name: string
  sku: string
  unitCode: string
  /** Still to invoice on open sale orders. */
  orderedPendingMilli: number
  /** Out of stock on delivery challans and not yet invoiced. */
  challanPendingMilli: number
  onHandMilli: number | null
  /** More is promised on orders than is on the shelf. */
  shortMilli: number
}

/** M19-22: the open sale orders and delivery challans, and what is pending item by item. */
export interface OpenDocumentsReport {
  asOf: string
  items: OpenDocumentRow[]
  pending: PendingItemRow[]
  counts: { open: number; partial: number; overdue: number }
}

/** The A4 page of a quotation, order or challan, for the preview. */
export interface DocumentA4Preview {
  salesDocumentId: number
  documentNumber: string
  document: InvoiceA4Document
  html: string
}

export interface SalesDocumentFilter {
  kind: SalesDocumentKind
  status?: SalesDocumentStatus | 'unfinished' | 'all' | undefined
  customerId?: number | undefined
  search?: string | undefined
  /** YYYY-MM-DD, by the day the document was made. */
  from?: string | undefined
  to?: string | undefined
  /** Only documents past their due date that are not finished. */
  overdue?: boolean | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface SalesDocumentPage {
  items: SalesDocumentSummary[]
  total: number
}

/** GST phase C: ask which tax a bill for this customer would carry. Saves nothing. */
export interface SupplyPreviewInput {
  customerId: number | null
  /** The cashier's choice so far, if any. */
  supply?: 'intra' | 'inter' | null | undefined
}

export interface SupplyPreview {
  /** Which tax the bill carries: `intra` is CGST and SGST, `inter` is IGST. */
  supply: 'intra' | 'inter'
  /** Where the goods are supplied, such as "33 Tamil Nadu"; null when it is the store's own state. */
  placeOfSupplyName: string | null
  /** True when the cashier can switch to the other choice (the buyer is in another state). */
  canChoose: boolean
  /** The state the goods would be delivered to if the cashier chooses IGST; null if none known. */
  otherStateName: string | null
}

export interface CheckoutInput {
  /** Client-generated idempotency key so retries/double-clicks never create duplicate bills (M11-08). */
  checkoutKey: string
  customerId?: number | null | undefined
  lines: CheckoutLineInput[]
  billDiscount?: Discount | null | undefined
  payments: CheckoutPaymentInput[]
  /** When checking out a resumed held bill, deletes the draft atomically if still present. */
  heldBillId?: number | null | undefined
  /**
   * GST phase C: where the goods are supplied. `intra`: the buyer collects them in the store's
   * state (CGST and SGST). `inter`: delivered to the buyer's state (IGST). Left out: decided from
   * the customer's GSTIN. Only a GST store uses it.
   */
  supply?: 'intra' | 'inter' | null | undefined
  /**
   * Where the goods on this bill are delivered. Left out: the customer's saved delivery address, if
   * any. It is kept on the sale with the buyer's other details.
   */
  shippingAddress?: string | null | undefined
  /** M11-18, M11-19: the buyer's order number and date, and details typed for this bill. */
  references?: SaleReferences | null | undefined
  /** M13-07: the number series the invoice number comes from. Left out: the standard series. */
  seriesId?: number | null | undefined
  /** M25-06: why a device with no serial number is sold. Needed when one is on the bill. */
  serialReason?: string | undefined
  overrideId?: string | undefined
}

/** M25-06: a device found by a serial or IMEI typed or scanned on the bill. */
export interface SaleSerialMatch {
  serialUnitId: number
  variantId: number
  /** Product and pack size together, as on the bill. */
  name: string
  sku: string
  serialPrimary: string
  serialSecondary: string | null
  isPlaceholder: boolean
  /** Whether it can be sold now: it is in stock. */
  sellable: boolean
  /** Why not, in words ("sold on invoice INV000012"), when it cannot be sold. */
  problem: string | null
}

/** M25-08: one device sold on a sale line, as the invoice shows it. */
export interface SaleLineSerial {
  serialPrimary: string
  serialSecondary: string | null
  /** The months recorded on the sale line when it was sold; 0 means no warranty. */
  warrantyMonths: number
  /** The last day the warranty covers (YYYY-MM-DD), or null when there is none. */
  warrantyEndsOn: string | null
}

export interface SaleLineDetail {
  saleItemId: number
  /** M11-15: the note typed on this line, if any. */
  note?: string | null | undefined
  lineNumber: number
  variantId: number
  description: string
  sku: string
  hsnCode: string | null
  unitCode: string
  allowsFraction: boolean
  quantityMilli: number
  unitPriceMinor: number
  /** M10-11: where the unit price came from; null for sales made before price lists. */
  priceSource: PriceSource | null
  priceListName: string | null
  /** M10-14: the offers the line was sold with, and what they took off each unit. */
  offerName: string | null
  offerSavingMinor: number
  grossMinor: number
  discountMinor: number
  netMinor: number
  taxableMinor: number
  taxMinor: number
  totalMinor: number
  taxes: TaxAmount[]
  /** M25-08: the devices sold on this line, when the Electronics module is on. */
  serials?: SaleLineSerial[]
}

export interface SalePaymentDetail {
  salePaymentId: number
  paymentMethodId: number
  methodCode: string
  methodName: string
  kind: PaymentKind
  amountMinor: number
  tenderedMinor: number | null
  changeMinor: number
  reference: string | null
  /** Present for UPI payments ("Recorded (not verified)", M12-03). */
  verificationNotice: string | null
}

/** A refund payment record linked to a return on a sale (M12-04). */
export interface ReturnRefundDetail {
  returnRefundId: number
  saleReturnId: number
  returnNumber: string
  saleId: number
  returnedAt: number
  paymentMethodId: number
  methodCode: string
  methodName: string
  kind: PaymentKind
  amountMinor: number
  reference: string | null
}

export interface SaleVoidInfo {
  voidedAt: number
  voidedByUserId: number
  voidedByName: string
  approvedByUserId: number | null
  approvedByName: string | null
  reason: string
}

/** M11-18, M11-19: the buyer's order number and date, and details the shop added to a bill. */
export interface SaleReferences {
  poNumber: string | null
  /** YYYY-MM-DD */
  poDate: string | null
  custom: { label: string; value: string }[]
}

export interface SaleDetail {
  saleId: number
  invoiceNumber: string
  checkoutKey: string
  completedAt: number
  cashierUserId: number
  cashierName: string
  customerId: number | null
  customerName: string | null
  /** M10-11: the customer's own price list when the sale was made. */
  priceListName: string | null
  pricesIncludeTax: boolean
  /** The GST state code the goods were supplied in. Null: the store's state (GST phase C). */
  placeOfSupplyCode: string | null
  /** M11-17: the days the customer had to pay this bill, when it was a credit bill with terms. */
  paymentTermsDays?: number | null | undefined
  grossMinor: number
  discountMinor: number
  taxableMinor: number
  taxMinor: number
  roundOffMinor: number
  grandTotalMinor: number
  paidMinor: number
  tenderedMinor: number
  changeMinor: number
  lines: SaleLineDetail[]
  taxSummary: TaxSummaryRow[]
  payments: SalePaymentDetail[]
  refunds: ReturnRefundDetail[]
  voidInfo: SaleVoidInfo | null
  /** Left out or null when the bill has none of these. */
  references?: SaleReferences | null | undefined
}

export type SaleStatusFilter = 'all' | 'completed' | 'voided'

export interface SaleListFilter {
  search?: string | undefined
  status?: SaleStatusFilter | undefined
  from?: number | undefined
  to?: number | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface SaleListItem {
  saleId: number
  invoiceNumber: string
  completedAt: number
  cashierName: string
  customerName: string | null
  /** M10-11: the customer's own price list when the sale was made. */
  priceListName: string | null
  lineCount: number
  grandTotalMinor: number
  paymentSummary: string
  isVoided: boolean
}

export interface SaleListPage {
  items: SaleListItem[]
  total: number
}

export interface VoidSaleInput {
  saleId: number
  reason: string
  overrideId?: string | undefined
}

export interface HeldBillLineInput {
  variantId: number
  quantityMilli: number
  unitPriceOverrideMinor?: number | null | undefined
  discountMinor?: number | undefined
  /** M25-06: the devices picked so far on the line; holding reserves none of them. */
  serialUnitIds?: number[] | undefined
}

export interface HoldBillInput {
  label: string | null
  customerId?: number | null | undefined
  items: HeldBillLineInput[]
  /** The held bill this cart was resumed from, replaced by this one in the same step. */
  replacesHeldBillId?: number | null | undefined
}

export interface HeldBillSummary {
  heldBillId: number
  label: string | null
  customerId: number | null
  customerName: string | null
  heldByUserId: number
  heldByName: string
  heldAt: number
  lineCount: number
  itemSummary: string
}

export interface HeldBillLineDetail {
  lineNumber: number
  item: ItemLookup
  quantityMilli: number
  unitPriceOverrideMinor: number | null
  discountMinor: number
  /** M25-06: the devices picked when the bill was held, each checked again now. */
  serials?: HeldBillSerial[] | undefined
}

export interface HeldBillSerial {
  serialUnitId: number
  serialPrimary: string
  serialSecondary: string | null
  isPlaceholder: boolean
  /** False when the device is no longer in stock: the cashier picks another. */
  available: boolean
  problem: string | null
}

export interface HeldBillDetail {
  heldBillId: number
  label: string | null
  customerId: number | null
  customerName: string | null
  /** M17-07: whether that customer may buy on credit now. */
  customerAllowsCredit: boolean
  heldByName: string
  heldAt: number
  items: HeldBillLineDetail[]
}

// ===========================================================================
// Printing, hardware & grocery extensions (M13, M21, M24)
// ===========================================================================

export type ReceiptPaperWidthMm = 58 | 80
export type PrintMode = 'driver' | 'escpos'

/** Device-local receipt & label printer settings stored in `app_settings` (M21-02, M21-03, M21-04). */
export interface PrinterConfig {
  /** Selected OS printer name; null uses the system default printer. */
  printerName: string | null
  /** Thermal paper width: 58 mm (32 columns) or 80 mm (48 columns) (M13-03). */
  paperWidthMm: ReceiptPaperWidthMm
  /** Windows printer driver vs. raw ESC/POS command stream (M21-04). */
  printMode: PrintMode
  /** Automatically send the receipt to the printer when checkout completes (M13-04). */
  autoPrintReceipt: boolean
  /** Send an ESC/POS cash-drawer kick pulse on cash sales when in ESC/POS mode (M21-04). */
  openCashDrawer: boolean
}

/**
 * A4-02 / A4-17: paper sizes for the invoice printer. A5 is a half sheet printed sideways
 * (landscape, 210 × 148 mm), the size of a small shop's pad bill.
 */
export type InvoicePaperSize = 'A4' | 'A5'
/** A4-17: how many copies of a new invoice print. */
export type InvoiceCopies = 1 | 2 | 3
export type InvoiceAutoPrint = 'none' | 'invoice'

/**
 * A4-02: the separate invoice printer of an electronics store (docs/planning/A4_INVOICE_PLAN.md §4.1).
 * Device-local, saved in `app_settings`. The receipt printer setting is not changed by it.
 */
export interface InvoicePrinterConfig {
  /** Switches the A4 invoice printer on. It needs a printer to be chosen. */
  enabled: boolean
  /** The OS printer for A4 paper. There is no "system default" for A4. */
  printerName: string | null
  paperSize: InvoicePaperSize
  /**
   * A4-17: copies of a new invoice, each marked for who keeps it. Left out means one. A reprint
   * and a PDF are always one page.
   */
  copies?: InvoiceCopies | undefined
  /** This is the shop's only printer: every bill prints on A4 and thermal receipts are off. */
  onlyPrinter: boolean
  /** Print the invoice when checkout completes. Always `invoice` while `onlyPrinter` is on. */
  autoPrintAfterCheckout: InvoiceAutoPrint
}

export interface LabelPrinterConfig {
  /** Selected OS printer name; null uses the receipt printer's name. */
  printerName: string | null
  sizeId: LabelSizeId
  fields: LabelFields
}

/** A4-16: the shop's logo for A4 documents, a PNG or JPEG data URL under 150 KB; null when none. */
export interface StoreLogo {
  dataUrl: string | null
}

export interface InvoicePrintJobResult {
  /** False when the person closed the "Save as PDF" window without saving. */
  printed: boolean
  /** "Save as PDF" when the page was saved as a file instead of printed. */
  printerName: string
  paperSize: InvoicePaperSize
  /** A4-14: where the PDF was saved; null when it was not. Absent for a print. */
  savedTo?: string | null | undefined
}

/** A4-14: any A4 page can be saved as a PDF file instead of being sent to the printer. */
export interface SaveAsPdf {
  pdf?: boolean | undefined
}

export interface PrinterDeviceInfo {
  name: string
  displayName: string
  isDefault: boolean
}

/** Store-level variable-weight EAN-13 scale barcode configuration (M24-02). */
export interface WeighBarcodeSettings {
  enabled: boolean
  weightPrefix: string
  pricePrefix: string
}

export interface PrintReceiptInput {
  saleId: number
  /** True when reprinting a past sale; requires `sale.reprint`. The copy looks like the original (M13-05). */
  isReprint?: boolean | undefined
  overrideId?: string | undefined
}

export interface PreviewReceiptInput {
  saleId: number
  isReprint?: boolean | undefined
}

export interface ReceiptPreview {
  saleId: number
  invoiceNumber: string
  paperWidthMm: ReceiptPaperWidthMm
  columns: number
  isReprint: boolean
  isVoided: boolean
  lines: string[]
  html: string
}

/** A4-05: the same request as a receipt, for the A4 invoice of a sale. */
export type PreviewInvoiceInput = PreviewReceiptInput
export type PrintInvoiceInput = PrintReceiptInput & SaveAsPdf

export interface InvoicePreview {
  saleId: number
  invoiceNumber: string
  isReprint: boolean
  isVoided: boolean
  /** The invoice as ready-to-show text, for the on-screen preview (the app cannot show HTML frames). */
  document: InvoiceA4Document
  /** The same invoice as one A4 page of HTML, as the printer receives it. */
  html: string
}

export interface PrintLabelItemInput {
  variantId: number
  copies: number
}

export interface PrintLabelsInput {
  items: PrintLabelItemInput[]
  packedDate?: string | null | undefined
  sizeId?: LabelSizeId | undefined
  fields?: LabelFields | undefined
  startAt?: number | undefined
}

export interface LabelPreview {
  sizeId: LabelSizeId
  labelCount: number
  pageCount: number
  warnings: string[]
  first: LabelContent
}

export interface PrintJobResult {
  printed: boolean
  printerName: string | null
  printMode: PrintMode
  paperWidthMm: ReceiptPaperWidthMm
  /** Byte count when `printMode === 'escpos'`. */
  escPosByteLength: number | null
}

// ---------------------------------------------------------------------------
// Suppliers and purchasing (M15)
// ---------------------------------------------------------------------------

export type SupplierStatusFilter = 'active' | 'archived' | 'all'

export interface SupplierInput {
  name: string
  contactPerson: string | null
  phone: string | null
  email: string | null
  address: string | null
  taxRegistrationNumber: string | null
  /**
   * M15-15: days the supplier gives to pay a bill (net 15 = 15); null for none.
   * Left out on an update, the terms stay as they are.
   */
  paymentTermsDays?: number | null | undefined
}

export interface SupplierUpdate extends SupplierInput {
  supplierId: number
}

export interface SupplierSummary extends SupplierInput {
  supplierId: number
  paymentTermsDays: number | null
  active: boolean
  /** Purchase orders and goods receipts on file for this supplier. */
  documentCount: number
}

/** M15-17: only suppliers the store owes money to, or those with overdue bills. */
export type SupplierDuesFilter = 'owed' | 'overdue'

export interface SupplierListFilter {
  search?: string | undefined
  status?: SupplierStatusFilter | undefined
  dues?: SupplierDuesFilter | undefined
  offset?: number | undefined
  limit?: number | undefined
}

/** A supplier on the list, with what the store owes them (M15-17). */
export interface SupplierListItem extends SupplierSummary {
  /** What the store owes now; negative when the supplier holds an advance. */
  balanceMinor: number
  /** What is still owed on bills whose due date has passed. */
  overdueMinor: number
}

export interface SupplierListPage {
  items: SupplierListItem[]
  total: number
}

/** M15-09: what was already owed when the store started recording purchases here. */
export interface SupplierOpeningBalance {
  supplierLedgerEntryId: number
  supplierId: number
  /** Positive: the store owes the supplier. Negative: the supplier owes the store. */
  amountMinor: number
  /** The business date the amount was owed on. */
  asOfDate: string
  recordedAt: number
  recordedByName: string
}

export interface SupplierOpeningBalanceInput {
  supplierId: number
  /** Positive: the store owes the supplier. Negative: the supplier owes the store. Never zero. */
  amountMinor: number
  asOfDate: string
}

export interface SupplierOpeningBalanceReversal {
  supplierId: number
  reason: string
}

/** How suppliers are paid (R11-02). Not the counter's payment methods. */
export type SupplierPaymentMethod = 'cash' | 'upi' | 'bank_transfer' | 'cheque'

/** M15-10: a payment to a supplier. Never edited; a mistake is reversed (M15-12). */
export interface SupplierPaymentInput {
  /** From the screen, once per payment form: a repeated save returns the payment already recorded. */
  requestKey: string
  supplierId: number
  amountMinor: number
  method: SupplierPaymentMethod
  /** The business date the money was paid (a cheque: the day it was written). */
  paidOn: string
  /** UPI or bank reference, or cheque number. Required for a cheque. */
  reference: string | null
  note: string | null
  /** M15-11: bills to set it against now. Leave out or [] to keep it on account. */
  allocations?: SupplierPaymentAllocationInput[] | undefined
}

export interface SupplierPayment {
  supplierPaymentId: number
  paymentNumber: string
  supplierId: number
  supplierName: string
  paidOn: string
  paidAt: number
  method: SupplierPaymentMethod
  amountMinor: number
  reference: string | null
  note: string | null
  recordedAt: number
  recordedByName: string
  /** Set against bills; the rest of the amount is on account. */
  allocatedMinor: number
  reversed: boolean
}

/** M15-11: how much of a bill payments have settled. Worked out, never stored. */
export type SupplierBillPaymentStatus = 'unpaid' | 'part_paid' | 'paid'

/** A posted goods receipt, seen as a bill to pay. */
export interface SupplierBill {
  goodsReceiptId: number
  receiptNumber: string
  supplierInvoiceNumber: string | null
  supplierInvoiceDate: string | null
  postedAt: number
  /** M15-15: from the supplier's terms when it was received; null if there were none. */
  dueDate: string | null
  /** Past its due date with something still to pay. */
  overdue: boolean
  goodsMinor: number
  gstMinor: number
  roundOffMinor: number
  totalMinor: number
  gstNotIncluded: boolean
  /** Set against it by payments that have not been reversed. */
  paidMinor: number
  outstandingMinor: number
  paymentStatus: SupplierBillPaymentStatus
}

export interface SupplierBillListFilter {
  supplierId: number
  /** 'outstanding' (default): only bills with something still to pay. */
  status?: 'outstanding' | 'all' | undefined
}

export interface SupplierPaymentAllocationInput {
  goodsReceiptId: number
  amountMinor: number
}

export interface SupplierPaymentAllocation extends SupplierPaymentAllocationInput {
  receiptNumber: string
  supplierInvoiceNumber: string | null
}

/** M15-11: the bills a payment settles. Replaces what was set before; [] leaves it all on account. */
export interface SupplierPaymentAllocationUpdate {
  supplierPaymentId: number
  allocations: SupplierPaymentAllocationInput[]
}

/** M15-12: how a payment was undone. The payment itself stays on record. */
export interface SupplierPaymentReversal {
  reversedAt: number
  reason: string
  reversedByName: string
  /** The manager who approved it, when someone without `supplier.pay` asked. */
  approvedByName: string | null
}

export interface SupplierPaymentDetail extends SupplierPayment {
  allocations: SupplierPaymentAllocation[]
  reversal: SupplierPaymentReversal | null
}

/** M15-12: undo a payment entered by mistake. */
export interface SupplierPaymentReversalInput {
  supplierPaymentId: number
  reason: string
  overrideId?: string | undefined
}

export interface SupplierPaymentResult {
  payment: SupplierPaymentDetail
  /** What the store owes the supplier after this payment; negative if the supplier owes the store. */
  balanceMinor: number
}

export interface SupplierPaymentListFilter {
  supplierId: number
  offset?: number | undefined
  limit?: number | undefined
}

export interface SupplierPaymentListPage {
  items: SupplierPayment[]
  total: number
}

// ---- Goods sent back to a supplier, and supplier credit notes (M15-13, M15-14) -------------------
// Money owed includes GST when the bill included it. GST input credit on returns waits for the practitioner.

/** A line of a posted bill that goods can still go back from. */
export interface SupplierReturnableLine {
  goodsReceiptItemId: number
  goodsReceiptId: number
  receiptNumber: string
  supplierInvoiceNumber: string | null
  variantId: number
  name: string
  sku: string
  unitCode: string
  allowsFraction: boolean
  unitCostMinor: number
  /** GST rate on this bill line in basis points, or null when no rate was entered. */
  gstRateBp: number | null
  receivedMilli: number
  /** Sent back already, not counting returns that were reversed. */
  returnedMilli: number
  /** Goods value already credited on this line, leaving out reversed notes. */
  creditedGoodsMinor: number
  /** GST already credited on this line, leaving out reversed notes. */
  creditedGstMinor: number
  /** Total of the bill this line came from (goods + GST + round-off, or goods only for older bills). */
  billTotalMinor: number
  /** Total already credited against lines of this bill, leaving out reversed notes. */
  billCreditedMinor: number
  /** True when the bill's total includes GST (bills received after Part B). */
  billIncludesGst: boolean
  /** On the shelf now; null when the item's stock is not tracked. */
  onHandMilli: number | null
  /** The most that can go back now: what is left of the bill line, and no more than is on the shelf. */
  returnableMilli: number
  /** Linked pack conversion saved on the receipt line, if linked when posted. */
  pack?: { factorMilli: number; stockUnitCode: string } | undefined
  /**
   * M15-20: for an item that tracks serial numbers (Electronics on), the devices of this bill line
   * that can go back: in stock or faulty. `returnableMilli` is then one unit for each. Null for
   * every other item.
   */
  devices: SupplierReturnDevice[] | null
}

/** A device that can go back to the supplier on a purchase return (M15-20). */
export interface SupplierReturnDevice {
  serialUnitId: number
  serialPrimary: string
  serialSecondary: string | null
  /** A faulty device goes back too, but it does not lower stock again (it was never counted). */
  status: 'IN_STOCK' | 'FAULTY'
}

export interface SupplierReturnableFilter {
  supplierId: number
  /** Only the lines of this bill. */
  goodsReceiptId?: number | undefined
}

/** M15-13: goods going back to the supplier. Stock goes down and the balance goes down. */
export interface SupplierReturnInput {
  /** From the screen, once per form: a repeated save returns the return already recorded. */
  requestKey: string
  supplierId: number
  /** The business date the goods left. */
  returnedOn: string
  /** Why they are going back. Required. */
  reason: string
  note: string | null
  /** The number on the supplier's own credit note, if they have already sent one. */
  supplierReference: string | null
  items: {
    goodsReceiptItemId: number
    quantityMilli: number
    /**
     * M15-20: the devices going back, for an item that tracks serial numbers: one for each unit,
     * each of which came in on this bill line and is in stock or faulty. Left out for other items.
     */
    serialUnitIds?: number[] | undefined
  }[]
  /** Set the value against the bills the goods came from. Default: yes. */
  settleAgainstBills?: boolean | undefined
}

/** M15-14: a credit from the supplier with no goods going back (a rate difference, a discount). */
export interface SupplierCreditNoteInput {
  requestKey: string
  supplierId: number
  issuedOn: string
  /** The number on the supplier's own credit note. */
  supplierReference: string | null
  reason: string
  lines: { description: string; amountMinor: number }[]
}

export type SupplierCreditNoteKind = 'return' | 'credit_note'

export interface SupplierCreditNote {
  supplierCreditNoteId: number
  /** PRT for a return, SCN for a credit note. */
  creditNoteNumber: string
  kind: SupplierCreditNoteKind
  supplierId: number
  supplierName: string
  issuedOn: string
  issuedAt: number
  supplierReference: string | null
  reason: string | null
  totalMinor: number
  /** Set against bills so far. */
  allocatedMinor: number
  /** Not yet set against a bill: credit the store can use on a later bill. Zero once reversed. */
  availableMinor: number
  reversed: boolean
  recordedAt: number
  recordedByName: string
}

export interface SupplierCreditNoteLine {
  lineNumber: number
  /** The item's name for goods sent back, or the text of an amount line. */
  description: string
  quantityMilli: number | null
  unitCode: string | null
  unitCostMinor: number | null
  /** The bill the goods came from. */
  receiptNumber: string | null
  amountMinor: number
  /** GST part of `amountMinor`; 0 for older bills, credit notes without goods, or lines with no rate. */
  gstMinor: number
  /** M15-20: the devices that went back on this line, with the state each was in. */
  devices: { serialPrimary: string; serialSecondary: string | null; faulty: boolean }[]
}

export type SupplierCreditNoteAllocation = SupplierPaymentAllocation

export type SupplierCreditNoteReversal = SupplierPaymentReversal

export interface SupplierCreditNoteDetail extends SupplierCreditNote {
  lines: SupplierCreditNoteLine[]
  allocations: SupplierCreditNoteAllocation[]
  reversal: SupplierCreditNoteReversal | null
}

export interface SupplierCreditNoteResult {
  creditNote: SupplierCreditNoteDetail
  /** What the store owes the supplier after this note; negative if the supplier owes the store. */
  balanceMinor: number
}

export interface SupplierCreditNoteListFilter {
  supplierId: number
  offset?: number | undefined
  limit?: number | undefined
}

export interface SupplierCreditNoteListPage {
  items: SupplierCreditNote[]
  total: number
}

/** Replaces the bills a note is set against. [] leaves all of it as credit for later. */
export interface SupplierCreditNoteAllocationUpdate {
  supplierCreditNoteId: number
  allocations: SupplierPaymentAllocationInput[]
}

/** Undo a note entered by mistake. Goods that went back come back into stock. */
export interface SupplierCreditNoteReversalInput {
  supplierCreditNoteId: number
  reason: string
  overrideId?: string | undefined
}

/** M15-16: what a line on the supplier statement is. */
export type SupplierStatementEntryKind =
  'opening' | 'adjustment' | 'bill' | 'payment' | 'credit_note' | 'reversal'

/** One line of the supplier statement, with the balance after it. */
export interface SupplierStatementEntry {
  /** Unique within the statement. */
  key: string
  kind: SupplierStatementEntryKind
  /** What a reversal takes back; for any other line, the same as `kind`. */
  of: Exclude<SupplierStatementEntryKind, 'reversal'>
  occurredAt: number
  /** The business date at the store. */
  date: string
  /** GRN, PV or SCN number; null for an opening balance or adjustment. */
  documentNumber: string | null
  /** The goods receipt behind a bill line. */
  goodsReceiptId: number | null
  /** The payment behind a payment line, or behind the reversal of one. */
  supplierPaymentId: number | null
  /** How a payment was made. */
  method: SupplierPaymentMethod | null
  /** The supplier's bill or credit note number, or the payment's reference. */
  reference: string | null
  /** The reason for a reversal, adjustment or credit note, or a payment's note. */
  note: string | null
  /** True when a later line takes this one back. */
  reversed: boolean
  /** Positive: the store owes more. Negative: the store owes less. */
  amountMinor: number
  balanceMinor: number
}

export interface SupplierStatementInput {
  supplierId: number
  /** First business date shown; leave out to start from the first entry. */
  from?: string | undefined
  /** Last business date shown; leave out for today. */
  to?: string | undefined
}

export interface SupplierStatement {
  supplierId: number
  supplierName: string
  from: string | null
  to: string
  /** The balance at the start of `from` (0 when the statement starts from the first entry). */
  broughtForwardMinor: number
  /** Oldest first, in statement order. */
  entries: SupplierStatementEntry[]
  /**
   * The period's movement, each net of its reversals:
   * closing = broughtForward + billed − paid − credited + other.
   */
  totals: { billedMinor: number; paidMinor: number; creditedMinor: number; otherMinor: number }
  closingBalanceMinor: number
}

export type PurchaseOrderStatus = 'draft' | 'confirmed' | 'closed' | 'cancelled'
export type PurchaseOrderStatusFilter = 'all' | PurchaseOrderStatus
export type GoodsReceiptStatus = 'draft' | 'posted'
export type GoodsReceiptStatusFilter = 'all' | GoodsReceiptStatus

export interface PurchaseLineInput {
  variantId: number
  quantityMilli: number
  unitCostMinor: number
  /** GST the supplier charged on this line, in basis points (500 = 5%). Receipts only; null or left out when not known. */
  gstRateBp?: number | null | undefined
}

export interface PurchaseOrderInput {
  /** Leave out to start a new order; give a draft's id to replace its contents. */
  purchaseOrderId?: number | undefined
  supplierId: number
  notes: string | null
  lines: PurchaseLineInput[]
  /** Confirm the order straight away instead of keeping it as a draft. */
  confirm?: boolean | undefined
}

export interface PurchaseLineDetail {
  lineNumber: number
  variantId: number
  name: string
  sku: string
  unitCode: string
  allowsFraction: boolean
  quantityMilli: number
  unitCostMinor: number
  /** Quantity × unit cost, rounded to the minor unit (before GST). */
  totalMinor: number
  /**
   * On a receipt: the GST rate entered for the line, or null. On an order: the item's current GST
   * rate, offered as the starting point when the goods arrive.
   */
  gstRateBp?: number | null | undefined
  /** GST on this receipt line, from v_goods_receipt_item_amounts. */
  gstMinor?: number | undefined
  /** Linked pack conversion to the smaller stock-holding pack, if linked. */
  pack?: { factorMilli: number; stockUnitCode: string } | undefined
}

/** An order line with how much of it has arrived (FR-062). */
export interface PurchaseOrderLineDetail extends PurchaseLineDetail {
  receivedMilli: number
  /** Ordered minus received; never below zero. */
  outstandingMilli: number
}

export interface PurchaseOrderReceiptRef {
  goodsReceiptId: number
  receiptNumber: string
  status: GoodsReceiptStatus
  postedAt: number | null
  totalMinor: number
}

export interface PurchaseOrderDetail {
  purchaseOrderId: number
  orderNumber: string
  status: PurchaseOrderStatus
  supplierId: number
  supplierName: string
  notes: string | null
  createdByName: string
  createdAt: number
  updatedAt: number
  confirmedAt: number | null
  closedAt: number | null
  cancelledAt: number | null
  totalMinor: number
  lines: PurchaseOrderLineDetail[]
  receipts: PurchaseOrderReceiptRef[]
}

export interface PurchaseOrderListFilter {
  search?: string | undefined
  status?: PurchaseOrderStatusFilter | undefined
  supplierId?: number | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface PurchaseOrderListItem {
  purchaseOrderId: number
  orderNumber: string
  status: PurchaseOrderStatus
  supplierId: number
  supplierName: string
  createdAt: number
  lineCount: number
  totalMinor: number
}

export interface PurchaseOrderListPage {
  items: PurchaseOrderListItem[]
  total: number
}

export interface PurchaseOrderCancelInput {
  purchaseOrderId: number
  reason?: string | null | undefined
}

/** M25-04: one device on a receipt line: its serial or IMEI as typed, or null for no serial. */
export interface SerialEntryInput {
  serialPrimary: string | null
  /** The second IMEI of a Dual-SIM phone. */
  serialSecondary?: string | null | undefined
}

/** M25-04: the serial numbers of the lines of a receipt that carry serials. */
export interface ReceiptSerialsInput {
  /** `lineNumber` is the receipt line (1 is the first). One entry per unit on the line. */
  lines: { lineNumber: number; entries: SerialEntryInput[] }[]
  /** Needed when an entry has no serial; also needs the `serial.override` permission. */
  placeholderReason?: string | undefined
  /** The person has seen the IMEI check-digit warnings and wants to go on. */
  confirmImeiWarnings?: boolean | undefined
}

/**
 * M25-05: the Enable serial tracking flow for a product that already has stock. The units
 * are counted out, tracking is switched on, and the devices are counted back in with their
 * serials, all in one step. The number of entries for an item becomes its new stock.
 */
export interface EnableSerialTrackingInput {
  productId: number
  warrantyMonths: number
  lines: { variantId: number; entries: SerialEntryInput[] }[]
  placeholderReason?: string | undefined
  confirmImeiWarnings?: boolean | undefined
}

/** WITH_SUPPLIER and REPLACED come with Release 1.2.2 (migration 0025). */
export type SerialStatusCode =
  'IN_STOCK' | 'SOLD' | 'FAULTY' | 'WRITTEN_OFF' | 'WITH_SUPPLIER' | 'REPLACED'

export type SerialEventCode =
  | 'RECEIVED'
  | 'ADJUSTED_IN'
  | 'SOLD'
  | 'SALE_VOIDED'
  | 'RETURNED_RESTOCK'
  | 'RETURNED_FAULTY'
  | 'RETURNED_WRITTEN_OFF'
  | 'ADJUSTED_OUT'
  | 'FAULTY_WRITTEN_OFF'
  | 'SERIAL_CORRECTED'
  // Release 1.2.2 (migration 0025): back to the supplier, and warranty replacements.
  | 'RETURNED_TO_SUPPLIER'
  | 'FAULTY_TO_SUPPLIER'
  | 'SUPPLIER_RETURN_REVERSED'
  | 'FAULTY_SUPPLIER_RETURN_REVERSED'
  | 'WARRANTY_REPLACED_OUT'
  | 'WARRANTY_REPLACEMENT_IN'

/** M25-11: one step in a device's history. */
export interface SerialLookupEvent {
  serialEventId: number
  eventType: SerialEventCode
  occurredAt: number
  byUserName: string
  approvedByUserName: string | null
  /** The document that caused it, e.g. a goods receipt or an invoice. */
  document: {
    type:
      | 'goods_receipt'
      | 'stock_adjustment'
      | 'sale'
      | 'sale_return'
      | 'purchase_return'
      | 'warranty_claim'
    number: string
  } | null
  returnCondition: 'sealed' | 'opened' | 'faulty' | null
  newSerialPrimary: string | null
  newSerialSecondary: string | null
  reason: string | null
}

export interface SerialLookupSale {
  saleId: number
  invoiceNumber: string
  soldAt: number
  customerName: string | null
  customerPhone: string | null
}

/**
 * Where a device stands on its warranty. `ended` is a sale that was voided or a device that
 * came back: there is no warranty to claim. `none` is a sale with 0 warranty months.
 */
export interface SerialLookupWarranty {
  state: 'in_warranty' | 'expired' | 'none' | 'ended'
  months: number
  /** The last day covered (YYYY-MM-DD); null when there is no warranty. */
  endsOn: string | null
  /** Why there is no active warranty, for `ended`. */
  note: string | null
}

export interface SerialLookupDevice {
  serialUnitId: number
  productName: string
  variantName: string | null
  sku: string
  serialPrimary: string
  serialSecondary: string | null
  isPlaceholder: boolean
  status: SerialStatusCode
  statusAt: number
  /** The sale the device was last sold on; null if it was never sold. */
  sale: SerialLookupSale | null
  warranty: SerialLookupWarranty | null
  history: SerialLookupEvent[]
}

export interface SerialLookupResult {
  devices: SerialLookupDevice[]
  /** More devices matched than are shown. */
  truncated: boolean
}

/** M25-16: a device a customer bought, with where its warranty stands. */
export interface CustomerDevice {
  serialUnitId: number
  productName: string
  variantName: string | null
  serialPrimary: string
  serialSecondary: string | null
  isPlaceholder: boolean
  saleId: number
  invoiceNumber: string
  soldAt: number
  status: SerialStatusCode
  warranty: SerialLookupWarranty
}

// ---------------------------------------------------------------------------
// Device reports (M19-16 to M19-18)
// ---------------------------------------------------------------------------

export type DeviceStatusFilter = SerialStatusCode | 'all'

/** M19-16: which devices to list; the default is the ones in stock. */
export interface DevicesInStockFilter {
  /** A serial number or IMEI, a product name or an SKU. */
  search?: string | undefined
  status?: DeviceStatusFilter | undefined
  /** Only devices still on a `PENDING-SERIAL-` number. */
  placeholdersOnly?: boolean | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface DeviceStockRow {
  serialUnitId: number
  productName: string
  variantName: string | null
  sku: string
  serialPrimary: string
  serialSecondary: string | null
  isPlaceholder: boolean
  status: SerialStatusCode
  /** When it reached this status. */
  statusAt: number
  /** When it first came into stock; null for a device with no such entry. */
  receivedAt: number | null
  /** The supplier on the goods receipt; null when it came in by a stock adjustment. */
  supplierName: string | null
  /** The goods receipt number, or null for a stock adjustment. */
  receiptNumber: string | null
}

/** Every device the store has ever had, by status, whatever the filter. */
export interface DevicesInStockTotals {
  inStock: number
  faulty: number
  writtenOff: number
  sold: number
  /** Devices still on a placeholder number while in stock or sold. */
  placeholdersOpen: number
}

export interface DevicesInStockReport {
  items: DeviceStockRow[]
  /** How many devices match the filter. */
  total: number
  totals: DevicesInStockTotals
}

export interface WarrantyReportFilter {
  /** Warranties ending from today up to this many days ahead (30, 60 or 90). */
  withinDays: number
}

export interface WarrantyReportRow {
  serialUnitId: number
  productName: string
  variantName: string | null
  serialPrimary: string
  serialSecondary: string | null
  isPlaceholder: boolean
  saleId: number
  invoiceNumber: string
  soldAt: number
  customerName: string | null
  customerPhone: string | null
  warrantyMonths: number
  /** The last day covered (YYYY-MM-DD). */
  endsOn: string
  /** Days from today to the end date; 0 on the last day. */
  daysLeft: number
}

export interface WarrantyReport {
  /** Today, as the store counts it (YYYY-MM-DD). */
  asOf: string
  withinDays: number
  items: WarrantyReportRow[]
  /** How many warranties end within 30, 60 and 90 days. */
  counts: { within30: number; within60: number; within90: number }
}

/** M19-20: a warranty claim that is not finished yet, on the warranty report. */
export interface OpenClaimRow {
  claimId: number
  claimNumber: string
  /** The day it was opened, as the store counts it (YYYY-MM-DD). */
  openedOn: string
  /** Whole days from the day it was opened to today; 0 when opened today. */
  daysOpen: number
  status: WarrantyClaimStatus
  outOfWarranty: boolean
  productName: string
  variantName: string | null
  serialPrimary: string
  serialSecondary: string | null
  invoiceNumber: string
  customerName: string | null
  customerPhone: string | null
  problem: string
  /** Where the device went, once sent. */
  serviceCentre: string | null
}

/** M19-20: the claims not yet handed back or cancelled, oldest first, with their totals. */
export interface OpenClaimsReport {
  asOf: string
  items: OpenClaimRow[]
  /** How many have been open 0–7, 8–30, 31–60 and over 60 days. */
  byAge: { label: string; count: number }[]
  /** Most claims first: products whose devices keep coming back. */
  byProduct: {
    productName: string
    variantName: string | null
    count: number
    oldestDays: number
  }[]
  outOfWarranty: number
}

export interface DevicesSoldFilter {
  from: string
  to: string
  search?: string | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface DeviceSoldRow {
  serialUnitId: number
  productName: string
  variantName: string | null
  serialPrimary: string
  serialSecondary: string | null
  isPlaceholder: boolean
  saleId: number
  invoiceNumber: string
  soldAt: number
  customerName: string | null
  customerPhone: string | null
  /** The last day of the warranty; null when the sale gave none. */
  warrantyEndsOn: string | null
  /** True when the device came back from this sale. */
  returned: boolean
}

export interface DevicesSoldReport {
  from: string
  to: string
  items: DeviceSoldRow[]
  total: number
  totals: { sold: number; returned: number; placeholders: number }
  byDay: { date: string; count: number }[]
  byProduct: { productName: string; variantName: string | null; count: number }[]
}

/** M25-09: fix a mistyped serial number, or give a placeholder device its real one. */
export interface CorrectSerialInput {
  serialUnitId: number
  serialPrimary: string
  /** The second IMEI. Leave out or null to have none: it replaces the old one. */
  serialSecondary?: string | null | undefined
  /** Why. Not needed to fill in a placeholder (it is recorded as a backfill). */
  reason?: string | undefined
  /** The person has seen the IMEI check-digit warning and wants to keep the number. */
  confirmImeiWarnings?: boolean | undefined
  overrideId?: string | undefined
}

export interface CorrectedSerial {
  serialUnitId: number
  serialPrimary: string
  serialSecondary: string | null
  /** True when the device had a PENDING-SERIAL number and now has its real one. */
  wasPlaceholder: boolean
}

// ---------------------------------------------------------------------------
// Warranty claims (M25-19, Release 1.2.2). Rules: docs/electronics.md §2.2, §4 and §10.
// ---------------------------------------------------------------------------

/** OPEN until the first step; then the latest step. HANDED_BACK and CANCELLED are final. */
export type WarrantyClaimStatus =
  'OPEN' | 'SENT' | 'REPAIRED' | 'REPLACED' | 'REJECTED' | 'HANDED_BACK' | 'CANCELLED'

export type WarrantyClaimStepType = Exclude<WarrantyClaimStatus, 'OPEN'>

/** One step of a claim, oldest first. */
export interface WarrantyClaimStep {
  stepId: number
  type: WarrantyClaimStepType
  occurredAt: number
  byUserName: string
  approvedByUserName: string | null
  /** SENT only: where the device went. */
  serviceCentre: string | null
  /** REPLACED only (M25-20): the new device and the last day of its warranty. */
  replacementSerialUnitId: number | null
  /** M25-15: the new device's serial (and second IMEI) as it is called now. */
  replacementSerial: string | null
  warrantyEndsOn: string | null
  note: string | null
}

export interface WarrantyClaim {
  claimId: number
  claimNumber: string
  status: WarrantyClaimStatus
  statusAt: number
  serialUnitId: number
  productName: string
  variantName: string | null
  serialPrimary: string
  serialSecondary: string | null
  /** The sale the warranty comes from. */
  saleId: number
  invoiceNumber: string
  customerName: string | null
  customerPhone: string | null
  problem: string
  /** The warranty had ended (or there was none) when the claim was opened (D2). */
  outOfWarranty: boolean
  /** Why it was opened out of warranty; null otherwise. */
  reason: string | null
  openedAt: number
  openedByUserName: string
  approvedByUserName: string | null
  steps: WarrantyClaimStep[]
}

/** A claim in a list: the same, without its steps. */
export type WarrantyClaimSummary = Omit<WarrantyClaim, 'steps'>

export interface OpenWarrantyClaimInput {
  serialUnitId: number
  problem: string
  /** Needed when the warranty has ended or the device has none. */
  reason?: string | undefined
  /** A repeated key returns the claim already opened with it. */
  requestKey: string
  overrideId?: string | undefined
}

/** A step on a claim. The note is needed to reject or cancel. */
export interface WarrantyClaimStepInput {
  claimId: number
  note?: string | undefined
  overrideId?: string | undefined
}

export interface SendWarrantyClaimInput extends WarrantyClaimStepInput {
  serviceCentre: string
}

/** M25-20: the new device the service centre gave in place of the claimed one (D1). */
export interface ReplaceWarrantyClaimInput {
  claimId: number
  serialPrimary: string
  serialSecondary?: string | null | undefined
  /** YYYY-MM-DD. Left out: the old device's end date (D4). A different date needs a note. */
  warrantyEndsOn?: string | undefined
  note?: string | undefined
  /** Keep an IMEI that fails the check digit. */
  confirmImeiWarnings?: boolean | undefined
  overrideId?: string | undefined
}

export interface WarrantyClaimFilter {
  /** `unfinished`: every claim not yet handed back or cancelled. Default `all`. */
  status?: WarrantyClaimStatus | 'unfinished' | 'all' | undefined
  /** The claims about this device: as the claimed device, or as the replacement it got. */
  serialUnitId?: number | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface WarrantyClaimList {
  items: WarrantyClaimSummary[]
  total: number
}

export interface SerialImportInput {
  /** The text of the CSV file. */
  csv: string
  /** The person has seen the IMEI check-digit warnings and wants to go on. */
  confirmImeiWarnings?: boolean | undefined
}

export interface SerialImportRowIssue {
  rowNumber: number
  message: string
}

/** What a serial CSV would do, worked out without saving anything (M25-05). */
export interface SerialImportPreview {
  rowCount: number
  /** Devices that would come in: the rows, when the file is good. */
  deviceCount: number
  /** By product: how many devices each would get. */
  products: { name: string; count: number }[]
  errors: SerialImportRowIssue[]
  /** IMEI check-digit warnings: allowed, but they need a confirmation to import. */
  warnings: SerialImportRowIssue[]
  /** No errors and at least one row. */
  canImport: boolean
}

export interface SerialImportResult {
  adjustmentNumber: string
  deviceCount: number
}

export interface GoodsReceiptInput {
  /** Leave out to start a new receipt; give a draft's id to replace its contents. */
  goodsReceiptId?: number | undefined
  supplierId: number
  /** The confirmed order this delivery fulfils; null for a direct purchase (M15-04). */
  purchaseOrderId: number | null
  supplierInvoiceNumber: string | null
  /** YYYY-MM-DD */
  supplierInvoiceDate: string | null
  lines: PurchaseLineInput[]
  /** Round-off in minor units, up to ₹10 either way, to match the supplier's bill. */
  roundOffMinor?: number | undefined
  /** Post now (adds the goods to stock) instead of saving a draft. */
  post: boolean
  /** On posting, set each item's cost price to what was paid (M15-05). */
  updateCosts?: boolean | undefined
  /** M25-04: serial numbers for devices on the lines. Only with `post`; a draft keeps none. */
  serials?: ReceiptSerialsInput | undefined
}

export interface GoodsReceiptPostInput {
  goodsReceiptId: number
  updateCosts?: boolean | undefined
  /** M25-04: serial numbers for devices on the lines. */
  serials?: ReceiptSerialsInput | undefined
}

export interface GoodsReceiptDetail {
  goodsReceiptId: number
  receiptNumber: string
  status: GoodsReceiptStatus
  supplierId: number
  supplierName: string
  purchaseOrderId: number | null
  orderNumber: string | null
  supplierInvoiceNumber: string | null
  supplierInvoiceDate: string | null
  createdByName: string
  createdAt: number
  postedAt: number | null
  postedByName: string | null
  /** M15-15: set when it is posted, from the supplier's payment terms. */
  paymentDueDate: string | null
  goodsMinor: number
  gstMinor: number
  roundOffMinor: number
  /** Bill total (goods + GST + round-off, or goods only for pre-B1 bills). */
  totalMinor: number
  gstMissingLines: number
  /** True for a posted receipt from before StorePro added GST to supplier bills. */
  gstNotIncluded: boolean
  lines: PurchaseLineDetail[]
}

export interface GoodsReceiptListFilter {
  search?: string | undefined
  status?: GoodsReceiptStatusFilter | undefined
  supplierId?: number | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface GoodsReceiptListItem {
  goodsReceiptId: number
  receiptNumber: string
  status: GoodsReceiptStatus
  supplierId: number
  supplierName: string
  orderNumber: string | null
  supplierInvoiceNumber: string | null
  /** When it was posted; for a draft, when it was started. */
  occurredAt: number
  lineCount: number
  totalMinor: number
  /** M15-11: whether payments have settled it. Null for a draft, which is not a bill yet. */
  paymentStatus: SupplierBillPaymentStatus | null
  /** M15-15: when it is due; null for a draft or a supplier with no terms. */
  paymentDueDate: string | null
}

export interface GoodsReceiptListPage {
  items: GoodsReceiptListItem[]
  total: number
}

export interface CostHistoryEntry {
  goodsReceiptId: number
  receiptNumber: string
  supplierName: string
  postedAt: number
  quantityMilli: number
  unitCostMinor: number
}

/** What an item has cost on posted goods receipts, newest first (M15-05). */
export interface CostHistory {
  variantId: number
  name: string
  sku: string
  unitCode: string
  /** The item's cost price today. */
  currentCostMinor: number | null
  entries: CostHistoryEntry[]
}

// ---------------------------------------------------------------------------
// Expenses (M18)
// ---------------------------------------------------------------------------

export type ExpenseStatusFilter = 'active' | 'voided' | 'all'

export interface ExpenseCategorySummary {
  expenseCategoryId: number
  name: string
  active: boolean
  /** Expenses filed under this category, voided ones included. */
  expenseCount: number
}

export interface ExpenseInput {
  expenseCategoryId: number
  /** The day the money was spent, YYYY-MM-DD in the store's time zone. */
  expenseDate: string
  amountMinor: number
  paymentMethodId: number
  description: string | null
}

export interface ExpenseUpdate extends ExpenseInput {
  expenseId: number
}

export interface ExpenseSummary extends ExpenseInput {
  expenseId: number
  categoryName: string
  paymentMethodName: string
  recordedByName: string
  recordedAt: number
  updatedAt: number
  /** A voided expense stays on record but is left out of totals. */
  voided: boolean
}

export interface ExpenseListFilter {
  search?: string | undefined
  categoryId?: number | undefined
  paymentMethodId?: number | undefined
  /** Inclusive business dates (YYYY-MM-DD). */
  from?: string | undefined
  to?: string | undefined
  status?: ExpenseStatusFilter | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface ExpenseListPage {
  items: ExpenseSummary[]
  /** How many expenses match the filter (all pages). */
  total: number
  /** The sum of the matching expenses that are not voided (all pages). */
  totalMinor: number
}

// ---------------------------------------------------------------------------
// Customers (M17)
// ---------------------------------------------------------------------------

export type CustomerStatusFilter = 'active' | 'archived' | 'all'

export interface CustomerInput {
  name: string
  /** Stored without spaces or dashes (`+919840012345`), so one number is one customer. */
  phone: string | null
  email: string | null
  address: string | null
  taxRegistrationNumber: string | null
  /** GST phase C: the customer's two-digit GST state code. Optional. */
  stateCode?: string | null | undefined
  /** Where goods are delivered, when it is not the address above. Optional. */
  shippingAddress?: string | null | undefined
  /** M11-17: days the customer has to pay a credit bill. Empty: the store's overdue days apply. */
  paymentTermsDays?: number | null | undefined
}

export interface CustomerUpdate extends CustomerInput {
  customerId: number
}

export interface CustomerSummary extends CustomerInput {
  customerId: number
  active: boolean
  /** M17-05: may buy on credit. */
  allowCredit: boolean
  /** M17-05: the customer's own limit; null means the store-wide default. */
  creditLimitMinor: number | null
  /** Completed sales that were not voided. */
  saleCount: number
  lastPurchaseAt: number | null
  /** M10-11: the customer's own price list; null means Standard prices only. */
  priceListId: number | null
  priceListName: string | null
}

/** M17-05: the store-wide credit settings. */
export interface CreditSettings {
  /** The limit for customers who have none of their own; null for no default. */
  defaultLimitMinor: number | null
  /** Money older than this many days counts as overdue. */
  overdueDays: number
}

/** M16-08: the store's return policy (docs/returns.md §9). */
export interface ReturnPolicy {
  /** Days after the sale a return is accepted; null for no time limit. */
  windowDays: number | null
  /** Whether a manager may approve a return after the window has passed. */
  managerCanOverride: boolean
  /**
   * M16-12: the most one return without an invoice may refund. Null means such
   * returns are off, which is how a store starts.
   */
  noInvoiceLimitMinor: number | null
}

/** M17-06: what a customer already owed when the store started recording credit here. */
export interface CustomerOpeningBalance {
  customerCreditEntryId: number
  customerId: number
  /** Positive: the customer owes the store. Negative: the store holds credit for them. */
  amountMinor: number
  /** The business date the amount was owed on. */
  asOfDate: string
  recordedAt: number
  recordedByName: string
}

export interface CustomerOpeningBalanceInput {
  customerId: number
  /** Positive: the customer owes the store. Negative: the store holds credit for them. Never zero. */
  amountMinor: number
  asOfDate: string
}

export interface CustomerOpeningBalanceReversal {
  customerId: number
  reason: string
}

/** M17-09: money received from a customer against what they owe. Never edited; reversed (M17-11). */
export interface CustomerReceiptInput {
  /** From the screen, once per form: a repeated save returns the repayment already recorded. */
  requestKey: string
  customerId: number
  amountMinor: number
  /** How it was paid: one of the counter's methods, never "On account". */
  paymentMethodId: number
  /** The business date the money was received. */
  receivedOn: string
  /** UPI reference and the like. Recorded, not verified. */
  reference: string | null
  note: string | null
  /** M17-10: invoices to set it against now. Leave out or [] to keep it on account. */
  allocations?: CustomerReceiptAllocationInput[] | undefined
}

/** M17-10: part of a repayment set against one credit invoice. */
export interface CustomerReceiptAllocationInput {
  saleId: number
  amountMinor: number
}

export interface CustomerReceiptAllocation extends CustomerReceiptAllocationInput {
  invoiceNumber: string
}

/** M17-10: replaces the invoices a repayment is set against; [] leaves it all on account. */
export interface CustomerReceiptAllocationUpdate {
  customerReceiptId: number
  allocations: CustomerReceiptAllocationInput[]
}

export type CustomerInvoicePaymentStatus = 'unpaid' | 'part_paid' | 'paid'

/** M17-10: a sale (partly) on credit, and what is still owed on it. */
export interface CustomerInvoice {
  saleId: number
  invoiceNumber: string
  completedAt: number
  /** What the sale put on the account. */
  chargedMinor: number
  /** Taken off it by returns refunded to the account. */
  returnedMinor: number
  /** Set against it by repayments that were not reversed. */
  paidMinor: number
  outstandingMinor: number
  paymentStatus: CustomerInvoicePaymentStatus
  /** Past its due date with something still owed. */
  overdue: boolean
  /** M11-17: the days the customer had to pay this bill; null: the store's overdue days applied. */
  paymentTermsDays?: number | null | undefined
  /** M11-17: the last day to pay, as YYYY-MM-DD. Set only when the bill had payment terms. */
  dueOn?: string | null | undefined
}

export interface CustomerInvoiceListFilter {
  customerId: number
  /** 'outstanding' (default): only invoices with something still owed. */
  status?: 'outstanding' | 'all' | undefined
}

/** M17-11: how and why a repayment was reversed. */
export interface CustomerReceiptReversal {
  reversedAt: number
  reason: string
  reversedByName: string
  approvedByName: string | null
}

export interface CustomerReceiptReversalInput {
  customerReceiptId: number
  reason: string
  overrideId?: string | undefined
}

/** M17-10: a repayment with the invoices it settles. M17-11: and its reversal, if any. */
export interface CustomerReceiptDetail extends CustomerReceipt {
  allocations: CustomerReceiptAllocation[]
  reversal: CustomerReceiptReversal | null
}

export interface CustomerReceipt {
  customerReceiptId: number
  receiptNumber: string
  customerId: number
  customerName: string
  receivedAt: number
  receivedOn: string
  paymentMethodId: number
  methodName: string
  methodKind: PaymentKind
  amountMinor: number
  reference: string | null
  note: string | null
  recordedAt: number
  recordedByName: string
  /** M17-10: set against invoices so far; the rest is on account. */
  allocatedMinor: number
  reversed: boolean
}

export interface CustomerReceiptResult {
  receipt: CustomerReceiptDetail
  /** What the customer owes after it. */
  balanceMinor: number
}

export interface CustomerReceiptListFilter {
  customerId: number
  offset?: number | undefined
  limit?: number | undefined
}

export interface CustomerReceiptListPage {
  items: CustomerReceipt[]
  total: number
}

/** M17-13: what a line on the customer's account statement is. */
export type CustomerStatementEntryKind =
  'opening' | 'adjustment' | 'sale' | 'void' | 'refund' | 'repayment' | 'reversal'

/** One line of the customer's account, with the balance after it. */
export interface CustomerStatementEntry {
  key: string
  kind: CustomerStatementEntryKind
  /** Which total it belongs to: a void counts under 'sale', a reversal under what it undoes. */
  of: 'opening' | 'adjustment' | 'sale' | 'refund' | 'repayment'
  occurredAt: number
  date: string
  /** Invoice, return or repayment number; null for an opening balance or adjustment. */
  documentNumber: string | null
  saleId: number | null
  customerReceiptId: number | null
  /** How a repayment was made. */
  methodName: string | null
  reference: string | null
  /** The reason for a reversal or adjustment, or a repayment's note. */
  note: string | null
  /** True when a later line takes this one back. */
  reversed: boolean
  /** Positive: the customer owes more. */
  amountMinor: number
  balanceMinor: number
}

export interface CustomerStatementInput {
  customerId: number
  from?: string | undefined
  to?: string | undefined
}

export interface CustomerStatement {
  customerId: number
  customerName: string
  from: string | null
  to: string
  broughtForwardMinor: number
  entries: CustomerStatementEntry[]
  /** closing = broughtForward + sold − refunded − repaid + other, each net of reversals. */
  totals: { soldMinor: number; refundedMinor: number; repaidMinor: number; otherMinor: number }
  closingBalanceMinor: number
}

/** M17-08: what a customer owes against what they may owe. */
export interface CustomerCreditStatus {
  customerId: number
  allowCredit: boolean
  /** Their own limit, or the store default; null when there is neither. */
  limitMinor: number | null
  usesDefaultLimit: boolean
  /** What they owe now; negative when the store holds credit for them. */
  balanceMinor: number
  /** How much more may go on account before the limit; null without a limit. */
  availableMinor: number | null
}

/** M17-05: whether a customer may buy on credit, and their own limit. */
export interface CustomerCreditInput {
  customerId: number
  allowCredit: boolean
  /** Null: the store-wide default applies. */
  creditLimitMinor: number | null
  overrideId?: string | undefined
}

export interface CustomerListFilter {
  search?: string | undefined
  status?: CustomerStatusFilter | undefined
  dues?: CustomerDuesFilter | undefined
  offset?: number | undefined
  limit?: number | undefined
}

/** M17-14: a customer on the list, with what they owe. */
export interface CustomerListItem extends CustomerSummary {
  /** What they owe now; negative when the store holds credit for them. */
  balanceMinor: number
  /** Still owed on invoices older than the store's overdue days. */
  overdueMinor: number
}

/** M17-14: only customers who owe money, or those with overdue invoices. */
export type CustomerDuesFilter = 'owes' | 'overdue'

export interface CustomerListPage {
  items: CustomerListItem[]
  total: number
}

export interface CustomerPurchase {
  saleId: number
  invoiceNumber: string
  completedAt: number
  lineCount: number
  grandTotalMinor: number
  /** What was refunded on returns against this invoice. */
  returnedMinor: number
  isVoided: boolean
}

export interface CustomerPurchasePage {
  customerId: number
  customerName: string
  items: CustomerPurchase[]
  total: number
  /** Billed minus refunded, over every sale that was not voided (all pages). */
  totalSpentMinor: number
}

// ---------------------------------------------------------------------------
// Returns and refunds (M16)
// ---------------------------------------------------------------------------

/** One invoice line, with how much of it can still come back. */
export interface ReturnableLine {
  saleItemId: number
  lineNumber: number
  variantId: number
  description: string
  sku: string
  unitCode: string
  allowsFraction: boolean
  /** M16-08: false when the product is marked as one that can't be returned. */
  returnable: boolean
  soldMilli: number
  returnedMilli: number
  returnableMilli: number
  unitPriceMinor: number
  /** M25-13: the devices sold on this line, for a product that tracks serial numbers. */
  serials?: ReturnableSerial[]
  /** What the whole line cost the customer after discounts, on the invoice's price basis. */
  netMinor: number
  /** Tax charged on the whole line. */
  taxes: ReturnTaxShare[]
}

export interface ReturnSummary {
  saleReturnId: number
  returnNumber: string
  returnedAt: number
  refundDueMinor: number
}

/** An invoice looked up for a return (M16-01). */
export interface ReturnableSale {
  saleId: number
  invoiceNumber: string
  completedAt: number
  customerId: number | null
  customerName: string | null
  pricesIncludeTax: boolean
  /** A voided invoice can't be returned. */
  isVoided: boolean
  /** M16-09: how old the invoice is against the store's return window. */
  window: ReturnWindowStatus
  lines: ReturnableLine[]
  /**
   * M17-12: what is still owed on this invoice's account part. A return
   * refunds to the account first, up to this, before any money is paid back.
   */
  onAccountOwedMinor: number
  /** How the customer paid, to suggest how to refund. */
  payments: {
    paymentMethodId: number
    methodName: string
    kind: PaymentKind
    amountMinor: number
  }[]
  /** Returns already made against this invoice. */
  returns: ReturnSummary[]
}

/** M25-13: the state a returned device is in. Limits what can happen to it (docs/returns.md §16). */
export type ReturnDeviceCondition = 'sealed' | 'opened' | 'faulty'

/** M25-13: one device coming back, found among those sold on the invoice line. */
export interface ReturnInputSerial {
  serialUnitId: number
  condition: ReturnDeviceCondition
}

/** M25-13: a device sold on an invoice line, and whether it can come back. */
export interface ReturnableSerial {
  serialUnitId: number
  serialPrimary: string
  serialSecondary: string | null
  returnable: boolean
  /** Why it cannot come back, in words. */
  problem: string | null
}

export interface ReturnInputLine {
  saleItemId: number
  quantityMilli: number
  disposition: ReturnDisposition
  /** M25-13: the devices coming back, one for each unit, for a product that tracks serial numbers. */
  serials?: ReturnInputSerial[] | undefined
  /** M16-14: why these goods are coming back; one of the store's active reasons. */
  returnReasonCode?: string | null | undefined
}

/** M16-14: one reason a return can be for, from the store's own list. */
export interface ReturnReason {
  returnReasonCode: string
  name: string
  sortOrder: number
  active: boolean
  /** Used on a return already, so it can be archived but never deleted. */
  inUse: boolean
}

export interface ReturnRefundInput {
  paymentMethodId: number
  amountMinor: number
  /** Such as a UPI transaction id. Recorded, not verified. */
  reference?: string | null | undefined
}

export interface ReturnInput {
  saleId: number
  reason: string | null
  lines: ReturnInputLine[]
  /** How the refund is paid. Must add up to exactly what is due. */
  refunds: ReturnRefundInput[]
  /**
   * M16-09: set to take a return after the return window. Needed when the
   * invoice is past it; a manager must be the one accepting (their own sign-in
   * or approval of a cashier's request).
   */
  acceptLate?: boolean | undefined
  /** A manager's approval, when the cashier's role can't take returns. */
  overrideId?: string | undefined
}

/** M16-12: one product coming back with no invoice. */
export interface NoInvoiceReturnLineInput {
  variantId: number
  quantityMilli: number
  disposition: ReturnDisposition
  /** What is credited for these goods: the catalogue price times the quantity, or an amount entered instead. */
  creditMinor: number
  /** M16-14: why these goods are coming back. */
  returnReasonCode?: string | null | undefined
}

/** M16-12: goods taken back with no invoice. */
export interface NoInvoiceReturnInput {
  /** Needed to refund to store credit; otherwise optional. */
  customerId: number | null
  /** Required: why there is no invoice, and why the goods are coming back. */
  reason: string
  lines: NoInvoiceReturnLineInput[]
  /** Must add up to exactly what is credited. */
  refunds: ReturnRefundInput[]
  /** A manager's approval, when the cashier's role can't take these returns. */
  overrideId?: string | undefined
}

/**
 * M16-13: goods coming back and replacement goods billed in one step. The
 * difference is paid or refunded once, in `settlement`.
 */
export interface ExchangeInput {
  /** Idempotency key of the replacement bill; repeating it returns the exchange already made. */
  checkoutKey: string
  /** The invoice the goods were bought on. */
  saleId: number
  reason: string | null
  returnLines: ReturnInputLine[]
  acceptLate?: boolean | undefined
  /** Who the replacement bill is for; the original invoice's customer when left out. */
  customerId?: number | null | undefined
  replacementLines: CheckoutLineInput[]
  billDiscount?: Discount | null | undefined
  /** GST phase C: as on a checkout. Left out: decided from the customer's GSTIN. */
  supply?: 'intra' | 'inter' | null | undefined
  /** M25-14: why a replacement device is sold with no serial number; needed when one is. */
  serialReason?: string | undefined
  /**
   * The one payment, or refund, of the difference. Empty when the two come to the same
   * amount; otherwise it must add up to exactly the difference.
   */
  settlement: CheckoutPaymentInput[]
  overrideId?: string | undefined
}

export interface ExchangeDetail {
  exchangeId: number
  createdAt: number
  returned: ReturnDetail
  sale: SaleDetail
  /** Replacement bill minus goods returned: positive was paid, negative was refunded. */
  differenceMinor: number
}

/** The return and the bill that were made together. */
export interface ExchangeLink {
  exchangeId: number
  saleReturnId: number
  returnNumber: string
  saleId: number
  invoiceNumber: string
}

export interface NoInvoiceReturnLineDetail {
  noInvoiceReturnItemId: number
  variantId: number
  description: string
  sku: string
  unitCode: string
  disposition: ReturnDisposition
  quantityMilli: number
  /** The catalogue price per unit that day. */
  catalogueUnitPriceMinor: number
  creditMinor: number
  /** True when the credit is not the catalogue price times the quantity. */
  priceEntered: boolean
  returnReasonCode: string | null
  returnReasonName: string | null
}

export interface NoInvoiceRefundDetail {
  paymentMethodId: number
  methodName: string
  kind: PaymentKind
  amountMinor: number
  reference: string | null
}

export interface NoInvoiceReturnDetail {
  noInvoiceReturnId: number
  returnNumber: string
  returnedAt: number
  processedByName: string
  reason: string
  customerId: number | null
  customerName: string | null
  lines: NoInvoiceReturnLineDetail[]
  refundDueMinor: number
  refundedMinor: number
  refunds: NoInvoiceRefundDetail[]
}

export interface NoInvoiceReturnListItem {
  noInvoiceReturnId: number
  returnNumber: string
  returnedAt: number
  processedByName: string
  customerName: string | null
  itemCount: number
  refundDueMinor: number
  reason: string
}

export interface NoInvoiceReturnListPage {
  items: NoInvoiceReturnListItem[]
  total: number
}

export interface ReturnLineDetail {
  saleReturnItemId: number
  saleItemId: number
  lineNumber: number
  description: string
  sku: string
  unitCode: string
  disposition: ReturnDisposition
  quantityMilli: number
  unitPriceMinor: number
  creditMinor: number
  taxMinor: number
  /** M16-14: why the goods came back; null on returns taken before reasons existed. */
  returnReasonCode: string | null
  returnReasonName: string | null
}

export interface ReturnDetail {
  saleReturnId: number
  returnNumber: string
  saleId: number
  invoiceNumber: string
  returnedAt: number
  processedByName: string
  reason: string | null
  customerName: string | null
  pricesIncludeTax: boolean
  lines: ReturnLineDetail[]
  creditMinor: number
  taxMinor: number
  /** Tax per component and rate, across the whole return. */
  taxSummary: ReturnTaxShare[]
  refundDueMinor: number
  refundedMinor: number
  refunds: ReturnRefundDetail[]
}

export interface ReturnListFilter {
  search?: string | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface ReturnListItem {
  saleReturnId: number
  returnNumber: string
  saleId: number
  invoiceNumber: string
  returnedAt: number
  processedByName: string
  customerName: string | null
  itemCount: number
  refundDueMinor: number
}

export interface ReturnListPage {
  items: ReturnListItem[]
  total: number
}

export interface ReturnReceiptInput {
  saleReturnId: number
  isReprint?: boolean | undefined
}

export interface ReturnReceiptPrintInput extends ReturnReceiptInput {
  overrideId?: string | undefined
}

/** A4-08: which return a credit note is for: one on an invoice, or one without. Exactly one id. */
export interface CreditNoteInput {
  saleReturnId?: number | undefined
  noInvoiceReturnId?: number | undefined
  isReprint?: boolean | undefined
}

export interface CreditNotePrintInput extends CreditNoteInput, SaveAsPdf {
  overrideId?: string | undefined
}

export interface CreditNotePreview {
  returnNumber: string
  isReprint: boolean
  /** The credit note as ready-to-show text, for the on-screen preview. */
  document: CreditNoteA4Document
  /** The same credit note as one A4 page of HTML, as the printer receives it. */
  html: string
}

export interface ReturnReceiptPreview {
  saleReturnId: number
  returnNumber: string
  paperWidthMm: ReceiptPaperWidthMm
  columns: number
  isReprint: boolean
  lines: string[]
  html: string
}

// ---------------------------------------------------------------------------
// Reports (M19)
// ---------------------------------------------------------------------------

/** Money in and out through one payment method over a report period. */
export interface PaymentTotal {
  paymentMethodId: number
  methodName: string
  kind: PaymentKind
  /** Received on bills in the period. */
  collectedMinor: number
  /** Paid back as refunds on returns in the period. */
  refundedMinor: number
  /** Collected minus refunded. */
  netMinor: number
}

/** The sales figures for a period; what each means is in `src/shared/reports.ts`. */
export interface SalesSummary {
  billCount: number
  grossMinor: number
  discountMinor: number
  taxMinor: number
  roundOffMinor: number
  billedMinor: number
  averageBillMinor: number
  refundCount: number
  refundsMinor: number
  refundedTaxMinor: number
  netSalesMinor: number
  voidedCount: number
  voidedMinor: number
  /** Real money only: "On account" is not a payment received (M17-07). */
  payments: PaymentTotal[]
  collectedMinor: number
  paidBackMinor: number
  netCollectedMinor: number
  /** M17-07: what those bills put on customers' accounts. Not collected. */
  soldOnCreditMinor: number
}

export interface DailySalesRow {
  /** The store's business date, YYYY-MM-DD. */
  date: string
  billCount: number
  grossMinor: number
  discountMinor: number
  taxMinor: number
  billedMinor: number
  refundsMinor: number
  netSalesMinor: number
}

export interface SalesReport {
  /** The first and last business dates, both included. */
  from: string
  to: string
  summary: SalesSummary
  /** One row for every date in the range, including days with no sales. */
  days: DailySalesRow[]
}

export type TopProductRank = 'quantity' | 'value'

export interface TopProductRow {
  variantId: number
  name: string
  sku: string
  unitCode: string
  soldMilli: number
  returnedMilli: number
  /** Sold minus returned. */
  netMilli: number
  /** What customers paid for the items sold (line total after discounts). */
  soldValueMinor: number
  returnedValueMinor: number
  netValueMinor: number
}

export interface TopProductsReport {
  from: string
  to: string
  rankBy: TopProductRank
  items: TopProductRow[]
}

export interface StockReportRow {
  variantId: number
  name: string
  sku: string
  unitCode: string
  categoryName: string | null
  onHandMilli: number
  reorderLevelMilli: number | null
  costPriceMinor: number | null
  /** On hand × cost price, for items in stock with a cost price; otherwise null. */
  valueMinor: number | null
  isLow: boolean
}

export interface StockReportTotals {
  /** Items matching the filter. */
  itemCount: number
  lowCount: number
  outCount: number
  /** Value at cost of the items in stock that have a cost price. */
  valueMinor: number
  /** Items in stock with no cost price, which the value leaves out. */
  itemsWithoutCost: number
}

export interface StockCategoryRow {
  /** Null for items with no category ("No category"). */
  categoryId: number | null
  label: string
  itemCount: number
  lowCount: number
  outCount: number
  valueMinor: number
  itemsWithoutCost: number
}

export interface StockReportFilter {
  search?: string | undefined
  categoryId?: number | undefined
  level?: StockLevelFilter | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface StockReport {
  items: StockReportRow[]
  totals: StockReportTotals
  byCategory: StockCategoryRow[]
}

export interface StockDetailRow {
  variantId: number
  name: string
  sku: string
  unitCode: string
  categoryName: string | null
  openingMilli: number
  inMilli: number
  outMilli: number
  closingMilli: number
  costPriceMinor: number | null
  /** Closing stock × current cost, if positive with cost; else null. */
  closingValueMinor: number | null
}

export interface StockDetailTotals {
  /** Items matching the filter, across all pages. */
  itemCount: number
  /** Value at current cost of matching items with positive stock and cost. */
  closingValueMinor: number
  /** Matching items with positive closing stock and no cost price. */
  itemsWithoutCost: number
}

export interface StockDetailFilter {
  from: string
  to: string
  search?: string | undefined
  categoryId?: number | undefined
  movedOnly?: boolean | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface StockDetailReport {
  from: string
  to: string
  items: StockDetailRow[]
  totals: StockDetailTotals
}

export type PartyItemSide = 'sales' | 'purchases'

export interface PartyItemRow {
  /** Null for walk-in customers. */
  partyId: number | null
  partyName: string
  variantId: number
  itemName: string
  sku: string
  unitCode: string
  quantityMilli: number
  amountMinor: number
}

export interface PartyItemsFilter {
  side: PartyItemSide
  from: string
  to: string
  partySearch?: string | undefined
  itemSearch?: string | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface PartyItemsReport {
  side: PartyItemSide
  from: string
  to: string
  items: PartyItemRow[]
  /** Rows matching on all pages. */
  total: number
  /** Sum of amounts across the whole filter. */
  totalAmountMinor: number
}

export interface StockMovementRow {
  occurredAt: number
  movementType: MovementType
  variantId: number
  name: string
  sku: string
  unitCode: string
  quantityDeltaMilli: number
  documentNumber: string
}

export interface StockMovementsFilter {
  from: string
  to: string
  movementType?: MovementType | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface StockMovementsReport {
  from: string
  to: string
  items: StockMovementRow[]
  total: number
}

export interface PurchaseSupplierRow {
  supplierId: number
  supplierName: string
  receiptCount: number
  goodsMinor: number
  gstMinor: number
  roundOffMinor: number
  totalMinor: number
}

export interface PurchaseReceiptRow {
  goodsReceiptId: number
  receiptNumber: string
  supplierId: number
  supplierName: string
  postedAt: number
  supplierInvoiceNumber: string | null
  orderNumber: string | null
  goodsMinor: number
  gstMinor: number
  roundOffMinor: number
  totalMinor: number
  gstNotIncluded: boolean
}

export interface PurchasesReportFilter {
  from: string
  to: string
  supplierId?: number | undefined
  offset?: number | undefined
  limit?: number | undefined
}

export interface PurchasesReport {
  from: string
  to: string
  /** Posted goods receipts in the period. */
  receiptCount: number
  goodsMinor: number
  gstMinor: number
  roundOffMinor: number
  totalMinor: number
  bySupplier: PurchaseSupplierRow[]
  /** The receipts themselves, newest first, one page. */
  receipts: PurchaseReceiptRow[]
}

export interface ExpenseCategoryTotal {
  expenseCategoryId: number
  name: string
  count: number
  totalMinor: number
}

export interface ExpenseMethodTotal {
  paymentMethodId: number
  methodName: string
  count: number
  totalMinor: number
}

export interface ExpensesReport {
  from: string
  to: string
  count: number
  totalMinor: number
  /** Voided expenses, which the figures above leave out. */
  voidedCount: number
  voidedMinor: number
  byCategory: ExpenseCategoryTotal[]
  byMethod: ExpenseMethodTotal[]
}

/** Which report to save as a CSV file, with the same choices the screen has (M22-03). */
/** M17-16: a customer who has owed money for longer than the chosen days. */
export interface CreditReminderRow {
  customerId: number
  name: string
  phone: string | null
  email: string | null
  /** What they owe now. */
  balanceMinor: number
  /** The part owed for longer than the chosen days (repayments settle the oldest first). */
  olderMinor: number
  lastRepaymentOn: string | null
  lastSaleOnAccountOn: string | null
}

export interface CreditRemindersReport {
  olderThanDays: number
  /** Today's business date, when the ages were worked out. */
  asOf: string
  items: CreditReminderRow[]
  totalOwedMinor: number
  totalOlderMinor: number
}

/** M19-14: how sales are split: by who rang them up, by what was sold, or by who bought. */
export type SalesBreakdownDimension = 'cashier' | 'category' | 'customer'

export interface SalesBreakdownRow {
  /** The cashier, category or customer id; 0 for walk-in customers and for items with no category. */
  key: number
  label: string
  /** Bills (for a category: bills that include it). */
  billCount: number
  grossMinor: number
  discountMinor: number
  taxMinor: number
  /** What was billed. For a category it is the lines' totals, before round-off. */
  billedMinor: number
  /** Refunds: for a cashier, those they processed; for a customer, on their bills. */
  refundsMinor: number
  netSalesMinor: number
  /** The part of the bills put on account; not worked out by category. */
  soldOnCreditMinor: number | null
}

export interface SalesBreakdownReport {
  from: string
  to: string
  by: SalesBreakdownDimension
  rows: SalesBreakdownRow[]
  /** The same totals as the sales report for the period. */
  totals: Omit<SalesBreakdownRow, 'key' | 'label'>
  /** Round-off belongs to a whole bill, not to a category, so it is shown here for category reports (0 otherwise). */
  unallocatedRoundOffMinor: number
}

/** M19-13: money collected in a period for one payment method, with sales and repayments apart. */
export interface CollectionRow {
  paymentMethodId: number
  methodName: string
  kind: PaymentKind
  /** Taken on bills (the money received, not what was put on account). */
  onSalesMinor: number
  /** Customers' repayments received with this method. */
  repaymentsMinor: number
  totalMinor: number
}

/** M19-21: one line of the day book. */
export type DayBookKind = 'sale' | 'return' | 'repayment' | 'supplier_payment' | 'expense'

export interface DayBookRow {
  at: number
  kind: DayBookKind
  /** Invoice, return, receipt or payment number; empty for an expense. */
  number: string
  /** The customer, supplier or expense category. */
  party: string
  /** What a sale came to, whether or not it was paid; null for the others. */
  billMinor: number | null
  /** Money that came in with the document: what was paid, not what was put on account. */
  inMinor: number
  /** Money that went out with it. */
  outMinor: number
  note: string | null
}

export interface DayBookReport {
  from: string
  to: string
  rows: DayBookRow[]
  inMinor: number
  outMinor: number
}

/** M19-25: what was given off sales, for one customer or one item. */
export interface DiscountRow {
  key: string
  label: string
  billCount: number
  /** What the lines came to before any discount. */
  grossMinor: number
  /** Line discounts and each bill discount's share, together. */
  discountMinor: number
  /** Discount as basis points of gross; null when there was no gross. */
  discountBp: number | null
}

export interface DiscountReport {
  from: string
  to: string
  totals: DiscountRow
  /** Customers who got the most discount first; "Walk-in" for bills with no customer. */
  byCustomer: DiscountRow[]
  /** Items that had the most discount first. */
  byItem: DiscountRow[]
}

export interface CollectionsReport {
  from: string
  to: string
  /** What customers owe today. Not limited to the period. */
  owedToStoreMinor: number
  /** What the store owes suppliers today. Not limited to the period. */
  owedByStoreMinor: number
  byMethod: CollectionRow[]
  onSalesMinor: number
  repaymentsMinor: number
  /** On bills plus repayments. */
  collectedMinor: number
}

/** M19-12: the money figures of the profit report for one day, item, category or the whole period. */
export interface ProfitFigures {
  /** Sales before tax, net of returns. Equals the two lines below added together. */
  revenueMinor: number
  /** Of that, the sales on lines that had a cost price when sold. */
  costedRevenueMinor: number
  /** Of that, the sales on lines with no cost price, and returns without an invoice. */
  uncostedRevenueMinor: number
  /** Cost of goods sold on the costed lines, net of goods that went back into stock. */
  costMinor: number
  /** Costed sales minus cost. */
  profitMinor: number
  /** Profit as basis points of costed sales; null when there were none. */
  marginBp: number | null
}

export interface ProfitGroup extends ProfitFigures {
  key: string
  label: string
}

/** M11-20: a price this customer was charged for an item on an earlier bill. */
export interface LastPrice {
  invoiceNumber: string
  completedAt: number
  unitPriceMinor: number
  quantityMilli: number
}

/** M11-22: what one bill earned. Needs `report.profit`. */
export interface SaleProfit {
  /** Sales before tax. */
  revenueMinor: number
  /** Cost of the goods on the lines that had a cost price when sold. */
  costMinor: number
  /** Sales before tax on lines that had a cost price. */
  costedRevenueMinor: number
  /** Costed sales minus cost. */
  profitMinor: number
  /** How many lines had no cost price, so are not in the profit. */
  uncostedLines: number
}

/** M19-24: profit on goods sold, less the shop's expenses, over a period. */
export interface ProfitAndLossReport {
  from: string
  to: string
  /** Sales before tax, net of returns. */
  salesMinor: number
  /** Sales on lines that had no cost price; they are in `salesMinor` but not in the profit. */
  uncostedSalesMinor: number
  /** Cost of the goods sold on the lines that had a cost price. */
  costMinor: number
  /** Costed sales minus cost. */
  grossProfitMinor: number
  /** Expenses of the period (voided ones left out), largest first. */
  expenses: ExpenseCategoryTotal[]
  expensesMinor: number
  /** Gross profit minus expenses. Negative: a loss. */
  netProfitMinor: number
}

export interface ProfitReport {
  from: string
  to: string
  summary: ProfitFigures
  /** One row for every date in the period. */
  days: ProfitGroup[]
  /** Items, most profit first. */
  byProduct: ProfitGroup[]
  byCategory: ProfitGroup[]
  /** M19-23: each bill with its sales, cost and profit; a return counts against its own bill. */
  byBill: ProfitGroup[]
}

/** M19-10: a customer who owes money, with how old it is. */
export interface ReceivableRow {
  customerId: number
  name: string
  phone: string | null
  /** What they owe now. */
  balanceMinor: number
  /** What they owe, split by how long ago it was put on their account. */
  ageing: Ageing
  lastRepaymentOn: string | null
}

export interface ReceivablesReport {
  /** Today's business date, when the ages were worked out. */
  asOf: string
  /** Customers who owe money, the largest balance first. */
  items: ReceivableRow[]
  /** What all of them owe together. */
  totalOwedMinor: number
  ageing: Ageing
  /** Money customers have paid ahead, which the store owes back. Not taken off the total owed. */
  advancesMinor: number
}

/** M19-11: a supplier the store owes money to, with how old it is and what is due. */
export interface PayableRow {
  supplierId: number
  name: string
  /** What the store owes now. */
  balanceMinor: number
  ageing: Ageing
  /** Still owed on bills whose payment date has passed. */
  overdueMinor: number
  /** Still owed on bills due from today to the end of the week. */
  dueThisWeekMinor: number
}

export interface PayablesReport {
  asOf: string
  /** The last day counted as "due this week". */
  weekEnd: string
  items: PayableRow[]
  totalOwedMinor: number
  ageing: Ageing
  overdueMinor: number
  dueThisWeekMinor: number
  /** Money paid to suppliers ahead of bills, which they owe back. Not taken off the total owed. */
  advancesMinor: number
}

/** M16-15: one returned line, from a return on an invoice or one without. */
export interface ReturnsReportLine {
  returnNumber: string
  returnedAt: number
  /** Null for a return without an invoice. */
  invoiceNumber: string | null
  cashierName: string
  description: string
  sku: string
  unitCode: string
  quantityMilli: number
  disposition: ReturnDisposition
  /** Null when no reason was recorded. */
  reasonName: string | null
  /** What was refunded for these goods, tax included. */
  valueMinor: number
}

/** M16-15: returns grouped by one thing (reason, goods, cashier or day). */
export interface ReturnsReportGroup {
  key: string
  label: string
  returnCount: number
  lineCount: number
  refundedMinor: number
  writtenOffMinor: number
}

export interface ReturnsReportProduct {
  variantId: number
  description: string
  sku: string
  unitCode: string
  quantityMilli: number
  lineCount: number
  refundedMinor: number
  writtenOffMinor: number
}

export interface ReturnsReport {
  from: string
  to: string
  summary: {
    returnCount: number
    /** Of those, how many were taken without an invoice. */
    withoutInvoiceCount: number
    lineCount: number
    refundedMinor: number
    restockedMinor: number
    quarantinedMinor: number
    writtenOffMinor: number
  }
  days: ReturnsReportGroup[]
  byReason: ReturnsReportGroup[]
  byDisposition: ReturnsReportGroup[]
  byCashier: ReturnsReportGroup[]
  byProduct: ReturnsReportProduct[]
  /** One page of the returned lines, newest first. */
  lines: ReturnsReportLine[]
  total: number
}

export interface ReturnsReportFilter {
  from: string
  to: string
  offset?: number | undefined
  limit?: number | undefined
}

export type ReportExportRequest =
  | { report: 'sales'; from: string; to: string }
  | { report: 'top-products'; from: string; to: string; rankBy: TopProductRank }
  | {
      report: 'stock'
      search?: string | undefined
      categoryId?: number | undefined
      level?: StockLevelFilter | undefined
    }
  | {
      report: 'stock-detail'
      from: string
      to: string
      search?: string | undefined
      categoryId?: number | undefined
      movedOnly?: boolean | undefined
    }
  | {
      report: 'party-items'
      side: PartyItemSide
      from: string
      to: string
      partySearch?: string | undefined
      itemSearch?: string | undefined
    }
  | { report: 'stock-movements'; from: string; to: string; movementType?: MovementType | undefined }
  | { report: 'purchases'; from: string; to: string; supplierId?: number | undefined }
  | { report: 'expenses'; from: string; to: string }
  | { report: 'credit-reminders'; olderThanDays: number }
  | { report: 'returns'; from: string; to: string }
  | { report: 'receivables' }
  | { report: 'profit'; from: string; to: string }
  | { report: 'day-book'; from: string; to: string }
  | { report: 'profit-and-loss'; from: string; to: string }
  | { report: 'discounts'; from: string; to: string }
  | { report: 'sales-by'; by: SalesBreakdownDimension; from: string; to: string }
  | { report: 'payables' }
  | {
      report: 'devices-in-stock'
      search?: string | undefined
      status?: DeviceStatusFilter | undefined
      placeholdersOnly?: boolean | undefined
    }
  | { report: 'warranty'; withinDays: number }
  | { report: 'open-claims' }
  | { report: 'open-documents' }
  | { report: 'devices-sold'; from: string; to: string; search?: string | undefined }

/** When the store sells: bills and what was billed in each hour of the day, over a period. */
export interface SalesByHourReport {
  from: string
  to: string
  /** Always 24 rows, hour 0 to 23 at the store. */
  hours: Array<{ hour: number; billCount: number; billedMinor: number }>
}

/** The GST on a set of documents, by kind. Minor units. */
export interface GstTaxFigures {
  taxableMinor: number
  cgstMinor: number
  sgstMinor: number
  igstMinor: number
  cessMinor: number
}

/** The figures the GST tab shows before the workbook is saved, and the same ones the workbook's Summary sheet holds. */
export interface GstSummary {
  from: string
  to: string
  storeName: string
  storeGstin: string | null
  /** Taken from the first two digits of the GSTIN. */
  storeState: string | null
  invoiceCount: number
  b2bInvoiceCount: number
  creditNoteCount: number
  voidedCount: number
  sales: GstTaxFigures
  creditNotes: GstTaxFigures
  /** Sales minus credit notes. */
  net: GstTaxFigures
  /** Goods received in the period: tax credit that can be claimed, and what could not be counted. */
  purchases: {
    /** Posted goods receipts in the period. */
    receiptCount: number
    itc: GstTaxFigures
    unregisteredTaxableMinor: number
    rateMissingLines: number
  }
  /** Net outward supplies by GST rate, in basis points. */
  byRate: Array<{ rateBp: number; taxableMinor: number; taxMinor: number }>
  /** What the file does not cover or could not work out, in plain words. */
  notes: string[]
}

export type ReportExportResult =
  /** The file was written; `rows` counts the data rows of its main table. */
  | { status: 'saved'; fileName: string; rows: number }
  /** The person closed the save dialog. */
  | { status: 'cancelled' }

// ---------------------------------------------------------------------------
// Backup and restore (M20)
// ---------------------------------------------------------------------------

export type BackupTriggerKind = 'manual' | 'scheduled' | 'pre_restore'
export type BackupRunStatus = 'succeeded' | 'failed'

export interface BackupConfig {
  autoBackupEnabled: boolean
  scheduleIntervalHours: number
  retentionCount: number
  /** Custom backup folder; null uses `%APPDATA%\StorePro\backups`. */
  destinationDir: string | null
}

export interface BackupRunSummary {
  backupRunId: number
  triggerKind: BackupTriggerKind
  status: BackupRunStatus
  startedAt: number
  finishedAt: number
  createdByName: string | null
  filePath: string | null
  fileSizeBytes: number | null
  sha256Checksum: string | null
  appVersion: string
  schemaVersion: number
  errorMessage: string | null
}

export interface BackupStatus {
  config: BackupConfig
  resolvedDestinationDir: string
  lastSuccessfulBackup: BackupRunSummary | null
  lastFailedBackup: BackupRunSummary | null
  hasUnresolvedFailureAlert: boolean
  recentRuns: BackupRunSummary[]
}

export interface BackupMetadata {
  format: 'storepro-backup-v1'
  createdAt: number
  appVersion: string
  schemaVersion: number
  sha256Checksum: string
  fileSizeBytes: number
  storeName: string | null
  encryption: 'none'
  triggerKind: BackupTriggerKind
}

export interface BackupValidationResult {
  valid: boolean
  filePath: string
  fileSizeBytes: number
  sha256Checksum: string
  checksumVerified: boolean
  hasMetadataSidecar: boolean
  appVersion: string | null
  schemaVersion: number
  currentSchemaVersion: number
  needsMigration: boolean
  storeName: string | null
  productCount: number
  saleCount: number
  errorMessage: string | null
}

export interface BackupRestoreInput {
  filePath: string
  /** In production, relaunches Electron after swapping the DB; tests pass false. */
  relaunchAfterRestore?: boolean | undefined
}

export interface BackupRestoreResult {
  restoredFromPath: string
  safetyCopyPath: string
  fromSchemaVersion: number
  toSchemaVersion: number
  migrationsApplied: number[]
  relaunchScheduled: boolean
}

// ---------------------------------------------------------------------------
// CSV Product Import (M22-01, M22-02)
// ---------------------------------------------------------------------------

export interface ProductCsvColumnMapping {
  productName?: string | undefined
  variantName?: string | undefined
  sku?: string | undefined
  barcode?: string | undefined
  category?: string | undefined
  unitCode?: string | undefined
  sellingPrice?: string | undefined
  mrp?: string | undefined
  costPrice?: string | undefined
  taxClass?: string | undefined
  hsnCode?: string | undefined
  reorderLevel?: string | undefined
  location?: string | undefined
  tracksInventory?: string | undefined
}

export interface ProductImportInput {
  csvText: string
  mapping?: ProductCsvColumnMapping | undefined
}

export interface ProductImportRowIssue {
  field: string
  message: string
}

export interface ProductImportRowPreview {
  /** 1-based CSV row number (row 1 is header, so first data row is 2). */
  rowNumber: number
  valid: boolean
  productName: string
  variantName: string | null
  sku: string | null
  barcodes: string[]
  categoryName: string | null
  /** True when the category doesn't exist yet and will be created on commit. */
  willCreateCategory: boolean
  unitCode: string
  sellingPriceMinor: number | null
  mrpMinor: number | null
  costPriceMinor: number | null
  taxClassName: string | null
  hsnCode: string | null
  reorderLevelMilli: number | null
  location?: string | null | undefined
  tracksInventory: boolean
  customValues?: { name: string; value: string }[] | undefined
  issues: ProductImportRowIssue[]
}

export interface ProductImportPreview {
  totalRows: number
  validRowCount: number
  errorRowCount: number
  productCountToCreate: number
  variantCountToCreate: number
  categoriesToCreate: string[]
  detectedHeaders: string[]
  resolvedMapping: Required<ProductCsvColumnMapping>
  customFields?: string[] | undefined
  rows: ProductImportRowPreview[]
}

export interface ProductImportCommitResult {
  importedRowCount: number
  createdProductCount: number
  createdVariantCount: number
  createdCategoryCount: number
}

/** M17-17: a CSV of customers, with their credit and opening balances. */
export interface CustomerImportInput {
  csvText: string
}

export interface CustomerImportRowPreview {
  /** CSV line number (line 1 is the header). */
  rowNumber: number
  valid: boolean
  name: string
  phone: string | null
  email: string | null
  allowCredit: boolean
  /** Their own limit; null for the store default (or no credit). */
  creditLimitMinor: number | null
  /** Positive: the customer owes the store. Negative: credit held for them. */
  openingBalanceMinor: number | null
  openingBalanceDate: string | null
  issues: ProductImportRowIssue[]
}

export interface CustomerImportPreview {
  totalRows: number
  validRowCount: number
  errorRowCount: number
  /** Sum of the opening balances on valid rows. */
  openingBalanceTotalMinor: number
  rows: CustomerImportRowPreview[]
}

export interface CustomerImportCommitResult {
  importedCount: number
  withOpeningBalance: number
  allowedCredit: number
}

export interface ProductImportTemplate {
  filename: string
  csvText: string
  columns: { header: string; required: boolean; description: string; example: string }[]
}

/** Where a line's unit price came from (M10-09); `manual` is a price the cashier typed. */
export type PriceSource = 'catalogue' | 'standard_list' | 'customer_list' | 'manual'

/** What a line costs per unit for this customer, and why (M10-11). */
export interface ResolvedLinePrice {
  variantId: number
  /** What the line costs for each unit after any offers. */
  unitPriceMinor: number
  /** M10-14: the price before offers. */
  listUnitPriceMinor: number
  offers: AppliedOffer[]
  source: Exclude<PriceSource, 'manual'>
  priceListId: number | null
  priceListName: string | null
  /** For a quantity price, the quantity it starts at. */
  minQuantityMilli: number
  validFrom: string | null
  validTo: string | null
}

export interface ResolvePricesInput {
  customerId: number | null
  lines: { variantId: number; quantityMilli: number }[]
}

/** A price list (M10-08). Standard applies to every customer and cannot be archived. */
export interface PriceList {
  priceListId: number
  name: string
  isStandard: boolean
  archived: boolean
  /** Prices in force today (not archived). */
  itemCount: number
  /** Customers using this list as their own. */
  customerCount: number
}

/** One price for one product in a list, with the catalogue price beside it. */
export interface PriceListItem {
  priceListItemId: number
  priceListId: number
  variantId: number
  productName: string
  variantName: string | null
  sku: string
  catalogueMinor: number
  priceMinor: number
  /** 0 means no smallest quantity. */
  minQuantityMilli: number
  /** Store days, both included; `null` means no limit. */
  validFrom: string | null
  validTo: string | null
  archived: boolean
}

export interface PriceListItemFilter {
  priceListId: number
  search?: string | undefined
  includeArchived?: boolean | undefined
  limit?: number | undefined
  offset?: number | undefined
}

/** M10-14: a date-limited offer on a product or a category. */
export interface Offer {
  offerId: number
  name: string
  kind: OfferKind
  /** Basis points for a percentage, minor units for each unit for an amount. */
  value: number
  productId: number | null
  productName: string | null
  categoryId: number | null
  categoryName: string | null
  /** Store days, both included. */
  validFrom: string
  validTo: string
  canCombine: boolean
  archived: boolean
  state: 'active' | 'upcoming' | 'ended' | 'archived'
}

export interface OfferInput {
  /** M10-15: say yes to a warning that the price is under the cost or the minimum margin. */
  acknowledgeLowPrice?: boolean | undefined
  name: string
  kind: OfferKind
  value: number
  productId: number | null
  categoryId: number | null
  validFrom: string
  validTo: string
  canCombine: boolean
}

/** One "from this quantity, this price" step of a product's quantity prices (M10-12). */
export interface QuantitySlab {
  minQuantityMilli: number
  priceMinor: number
}

export interface QuantityPricesInput {
  /** M10-15: say yes to a warning that the price is under the cost or the minimum margin. */
  acknowledgeLowPrice?: boolean | undefined
  priceListId: number
  variantId: number
  slabs: QuantitySlab[]
}

/** A price that starts on a later day (M10-13). The price it replaces ends the day before. */
export interface SchedulePriceInput {
  /** M10-15: say yes to a warning that the price is under the cost or the minimum margin. */
  acknowledgeLowPrice?: boolean | undefined
  priceListId: number
  variantId: number
  priceMinor: number
  minQuantityMilli: number
  /** Store day, today or later. */
  from: string
}

export type PriceHistoryState = 'removed' | 'ended' | 'current' | 'upcoming'

/** One price a product has had in any list, with where it stands today (M10-13). */
export interface PriceHistoryEntry extends PriceListItem {
  listName: string
  state: PriceHistoryState
}

export interface PriceListItemPage {
  items: PriceListItem[]
  total: number
}

export interface PriceListItemInput {
  /** M10-15: say yes to a warning that the price is under the cost or the minimum margin. */
  acknowledgeLowPrice?: boolean | undefined
  priceListId: number
  variantId: number
  priceMinor: number
  minQuantityMilli: number
  validFrom: string | null
  validTo: string | null
}

export interface PriceListItemUpdate {
  /** M10-15: say yes to a warning that the price is under the cost or the minimum margin. */
  acknowledgeLowPrice?: boolean | undefined
  priceListItemId: number
  priceMinor: number
  minQuantityMilli: number
  validFrom: string | null
  validTo: string | null
}

/** Set a plain price for many products at a percentage over or under the catalogue price. */
export interface PriceListBulkInput {
  /** M10-15: say yes to a warning that the price is under the cost or the minimum margin. */
  acknowledgeLowPrice?: boolean | undefined
  priceListId: number
  /** Basis points, minus for under: -1000 is 10% under the catalogue price. */
  percentBp: number
  /** Only products in this category; `null` for all. */
  categoryId: number | null
  /** Round each price to this step, in minor units (1, 100 and so on). */
  roundingMinor: number
}

export interface PriceListBulkResult {
  added: number
  updated: number
  /** Prices held down to the product's MRP, which a price cannot go over. */
  capped: number
}

export interface PriceListImportInput {
  /** M10-15: say yes to a warning that the price is under the cost or the minimum margin. */
  acknowledgeLowPrice?: boolean | undefined
  priceListId: number
  csvText: string
}

export interface PriceListImportRowPreview {
  rowNumber: number
  sku: string
  productName: string | null
  priceMinor: number | null
  minQuantityMilli: number
  validFrom: string | null
  validTo: string | null
  valid: boolean
  issues: ProductImportRowIssue[]
}

export interface PriceListImportPreview {
  totalRows: number
  validRowCount: number
  errorRowCount: number
  rows: PriceListImportRowPreview[]
}

export interface PriceListImportCommitResult {
  added: number
  updated: number
}

export interface IpcContract {
  'app:get-info': { input: void; output: AppInfo }
  'app:get-startup-status': { input: void; output: StartupStatus }
  'licence:get-status': { input: void; output: LicenceStatus }
  'licence:activate': {
    input: { businessName: string; phone: string; email: string }
    output: LicenceStatus
  }
  'licence:apply-code': { input: { code: string }; output: LicenceStatus }
  'licence:refresh': { input: void; output: LicenceStatus }
  'update:get-status': { input: void; output: UpdateStatus }
  'update:check': { input: void; output: UpdateStatus }
  'update:download': { input: void; output: UpdateStatus }
  'update:install': { input: { withoutBackup: boolean }; output: UpdateStatus }
  'log:write': { input: RendererLogEntry; output: void }
  'auth:get-state': { input: void; output: AuthState }
  'auth:sign-in': { input: Credentials; output: SessionUser }
  'auth:sign-out': { input: void; output: void }
  'auth:lock': { input: void; output: void }
  'auth:unlock': { input: { password: string }; output: SessionUser }
  'auth:change-password': { input: PasswordChange; output: SessionUser }
  'auth:approve-override': { input: OverrideRequest; output: OverrideApproval }
  'auth:reset-with-recovery-key': { input: RecoveryKeyReset; output: void }
  'auth:get-help-request': { input: HelpRequest; output: HelpRequestCode }
  'auth:reset-with-help-code': { input: HelpCodeReset; output: void }
  'auth:get-recovery-key-status': { input: void; output: RecoveryKeyStatus }
  'auth:create-recovery-key': { input: { currentPassword: string }; output: NewRecoveryKey }
  'users:list': { input: void; output: UserSummary[] }
  'users:list-roles': { input: void; output: RoleSummary[] }
  'users:create': { input: NewUser; output: UserSummary }
  'users:update': { input: UserUpdate; output: UserSummary }
  'users:set-active': { input: { userId: number; active: boolean }; output: UserSummary }
  'users:reset-password': { input: { userId: number; newPassword: string }; output: UserSummary }
  'setup:get-options': { input: void; output: SetupOptions }
  'setup:complete': {
    input: { store: StoreProfileInput; administrator: NewAdministrator }
    output: SessionUser
  }
  'setup:complete-store': { input: StoreProfileInput; output: StoreProfile }
  'sample:load': { input: void; output: SessionUser }
  'sample:get-status': { input: void; output: SampleShopStatus }
  'sample:start-real-shop': { input: void; output: void }
  'store:get-profile': { input: void; output: StoreProfile | null }
  'store:update': { input: StoreProfileInput; output: StoreProfile }
  'connectivity:get-status': { input: void; output: ConnectivityStatus }
  'modules:list': { input: void; output: ModuleState[] }
  'modules:set-enabled': { input: { code: ModuleCode; enabled: boolean }; output: ModuleState[] }
  'audit:list': { input: AuditLogFilter; output: AuditLogPage }
  'audit:filter-options': { input: void; output: AuditFilterOptions }
  'catalog:list-categories': { input: void; output: CategorySummary[] }
  'catalog:create-category': { input: { name: string }; output: CategorySummary }
  'catalog:rename-category': {
    input: { categoryId: number; name: string }
    output: CategorySummary
  }
  'catalog:set-category-active': {
    input: { categoryId: number; active: boolean }
    output: CategorySummary
  }
  'catalog:list-units': { input: void; output: UnitInfo[] }
  'catalog:create-unit': {
    input: { unitCode: string; name: string; allowsFraction: boolean }
    output: UnitInfo
  }
  'catalog:rename-unit': { input: { unitCode: string; name: string }; output: UnitInfo }
  'catalog:list-fields': { input: void; output: ProductFieldInfo[] }
  'catalog:create-field': { input: { name: string }; output: ProductFieldInfo }
  'catalog:rename-field': {
    input: { productFieldId: number; name: string }
    output: ProductFieldInfo
  }
  'catalog:set-field-active': {
    input: { productFieldId: number; active: boolean }
    output: ProductFieldInfo
  }
  'tax:list-classes': { input: void; output: TaxClassSummary[] }
  'tax:create-class': { input: TaxClassInput; output: TaxClassSummary }
  'tax:update-class': { input: TaxClassInput & { taxClassId: number }; output: TaxClassSummary }
  'tax:set-class-active': {
    input: { taxClassId: number; active: boolean }
    output: TaxClassSummary
  }
  'pricing:get-settings': { input: void; output: PricingSettings }
  'pricing:update-policy': { input: PricingPolicy; output: PricingSettings }
  'products:list': { input: ProductListFilter; output: ProductListPage }
  'products:bulk-list': { input: BulkItemListFilter; output: BulkItemListPage }
  'products:bulk-update': {
    input: { items: BulkItemChange[] }
    output: { updatedItems: number }
  }
  'products:get': { input: { productId: number }; output: ProductDetail }
  'products:create': { input: NewProduct; output: ProductDetail }
  'products:update': { input: ProductUpdate; output: ProductDetail }
  'products:add-variant': { input: VariantInput & { productId: number }; output: ProductDetail }
  'products:update-variant': { input: VariantUpdate; output: ProductDetail }
  'products:set-active': { input: { productId: number; active: boolean }; output: ProductDetail }
  'products:set-variant-active': {
    input: { variantId: number; active: boolean }
    output: ProductDetail
  }
  'products:bulk-set-active': {
    input: { variantIds: number[]; active: boolean }
    output: { changedItems: number }
  }
  'products:link-pack': { input: LinkPackInput; output: ProductDetail }
  'products:unlink-pack': { input: { variantId: number }; output: ProductDetail }
  'products:find-by-barcode': { input: { barcode: string }; output: ItemLookup | null }
  'products:search': { input: { query: string; limit?: number | undefined }; output: ItemLookup[] }
  'inventory:list-reasons': { input: void; output: AdjustmentReason[] }
  'inventory:list': { input: StockListFilter; output: StockListPage }
  'inventory:movements': { input: MovementListFilter; output: MovementListPage }
  'inventory:adjust': { input: StockAdjustmentInput; output: StockAdjustmentDetail }
  'inventory:reconcile': { input: StockCountInput; output: StockAdjustmentDetail | null }
  'inventory:list-adjustments': { input: AdjustmentListFilter; output: AdjustmentListPage }
  'payments:list-methods': { input: void; output: PaymentMethodInfo[] }
  'payments:create-method': { input: PaymentMethodCreateInput; output: PaymentMethodInfo }
  'payments:update-method': { input: PaymentMethodUpdateInput; output: PaymentMethodInfo }
  'payments:set-method-active': {
    input: { paymentMethodId: number; active: boolean }
    output: PaymentMethodInfo
  }
  'sales:checkout': { input: CheckoutInput; output: SaleDetail }
  'sales:list': { input: SaleListFilter; output: SaleListPage }
  'sales:get': { input: { saleId: number }; output: SaleDetail }
  'sales:find-by-invoice': { input: { invoiceNumber: string }; output: SaleDetail | null }
  'sales:void': { input: VoidSaleInput; output: SaleDetail }
  'sales:hold': { input: HoldBillInput; output: HeldBillSummary }
  'sales:list-held': { input: void; output: HeldBillSummary[] }
  'sales:list-series': { input: void; output: InvoiceSeries[] }
  'sales:save-series': { input: InvoiceSeriesInput; output: InvoiceSeries[] }
  'sales:set-standard-yearly': { input: { resetsYearly: boolean }; output: InvoiceSeries[] }
  'sales:last-prices': {
    input: { customerId: number; variantId: number }
    output: LastPrice[]
  }
  'sales:preview-supply': { input: SupplyPreviewInput; output: SupplyPreview }
  'documents:create': { input: SalesDocumentInput; output: SalesDocumentDetail }
  'documents:update': { input: SalesDocumentUpdate; output: SalesDocumentDetail }
  'documents:cancel': {
    input: { salesDocumentId: number; reason: string }
    output: SalesDocumentDetail
  }
  'documents:get': { input: { salesDocumentId: number }; output: SalesDocumentDetail }
  'documents:list': { input: SalesDocumentFilter; output: SalesDocumentPage }
  'documents:record-advance': { input: OrderAdvanceInput; output: SalesDocumentDetail }
  'documents:of-sale': { input: { saleId: number }; output: SaleDocumentLink[] }
  'share:compose': { input: ShareTarget; output: SharePreview }
  'share:open': { input: ShareOpenInput; output: void }
  'share:get-templates': { input: void; output: MessageTemplates }
  'share:set-templates': { input: MessageTemplates; output: MessageTemplates }
  'documents:preview-a4': { input: { salesDocumentId: number }; output: DocumentA4Preview }
  'documents:print-a4': {
    input: { salesDocumentId: number; pdf?: boolean | undefined }
    output: InvoicePrintJobResult
  }
  'sales:resume-held': { input: { heldBillId: number }; output: HeldBillDetail }
  'sales:discard-held': { input: { heldBillId: number }; output: void }
  'printers:list': { input: void; output: PrinterDeviceInfo[] }
  'printers:get-config': { input: void; output: PrinterConfig }
  'printers:set-config': { input: PrinterConfig; output: PrinterConfig }
  'printers:test-print': { input: void; output: PrintJobResult }
  'printers:get-invoice-config': { input: void; output: InvoicePrinterConfig }
  'printers:set-invoice-config': { input: InvoicePrinterConfig; output: InvoicePrinterConfig }
  'printers:test-invoice-print': { input: void; output: InvoicePrintJobResult }
  'printers:get-label-config': { input: void; output: LabelPrinterConfig }
  'printers:set-label-config': { input: LabelPrinterConfig; output: LabelPrinterConfig }
  'printers:get-a4-extras': { input: void; output: A4ExtrasSettings }
  'printers:set-a4-extras': { input: A4ExtrasSettings; output: A4ExtrasSettings }
  'invoices:get-logo': { input: void; output: StoreLogo }
  'invoices:set-logo': { input: StoreLogo; output: StoreLogo }
  'invoices:preview': { input: PreviewInvoiceInput; output: InvoicePreview }
  'invoices:print': { input: PrintInvoiceInput; output: InvoicePrintJobResult }
  'receipts:preview': { input: PreviewReceiptInput; output: ReceiptPreview }
  'receipts:print': { input: PrintReceiptInput; output: PrintJobResult }
  'labels:preview': { input: PrintLabelsInput; output: LabelPreview }
  'labels:print': { input: PrintLabelsInput; output: PrintJobResult & { labelCount: number } }
  'grocery:get-weigh-barcode': { input: void; output: WeighBarcodeSettings }
  'grocery:set-weigh-barcode': { input: WeighBarcodeSettings; output: WeighBarcodeSettings }
  'suppliers:list': { input: SupplierListFilter; output: SupplierListPage }
  'suppliers:create': { input: SupplierInput; output: SupplierSummary }
  'suppliers:update': { input: SupplierUpdate; output: SupplierSummary }
  'suppliers:set-active': {
    input: { supplierId: number; active: boolean }
    output: SupplierSummary
  }
  'suppliers:get-opening-balance': {
    input: { supplierId: number }
    output: SupplierOpeningBalance | null
  }
  'suppliers:set-opening-balance': {
    input: SupplierOpeningBalanceInput
    output: SupplierOpeningBalance
  }
  'suppliers:reverse-opening-balance': { input: SupplierOpeningBalanceReversal; output: void }
  'suppliers:record-payment': { input: SupplierPaymentInput; output: SupplierPaymentResult }
  'suppliers:list-payments': { input: SupplierPaymentListFilter; output: SupplierPaymentListPage }
  'suppliers:get-payment': { input: { supplierPaymentId: number }; output: SupplierPaymentDetail }
  'suppliers:list-bills': { input: SupplierBillListFilter; output: SupplierBill[] }
  'suppliers:set-payment-allocations': {
    input: SupplierPaymentAllocationUpdate
    output: SupplierPaymentDetail
  }
  'suppliers:reverse-payment': {
    input: SupplierPaymentReversalInput
    output: SupplierPaymentResult
  }
  'suppliers:list-returnable': { input: SupplierReturnableFilter; output: SupplierReturnableLine[] }
  'suppliers:record-return': { input: SupplierReturnInput; output: SupplierCreditNoteResult }
  'suppliers:record-credit-note': {
    input: SupplierCreditNoteInput
    output: SupplierCreditNoteResult
  }
  'suppliers:list-credit-notes': {
    input: SupplierCreditNoteListFilter
    output: SupplierCreditNoteListPage
  }
  'suppliers:get-credit-note': {
    input: { supplierCreditNoteId: number }
    output: SupplierCreditNoteDetail
  }
  'suppliers:set-credit-note-allocations': {
    input: SupplierCreditNoteAllocationUpdate
    output: SupplierCreditNoteDetail
  }
  'suppliers:reverse-credit-note': {
    input: SupplierCreditNoteReversalInput
    output: SupplierCreditNoteResult
  }
  'suppliers:get-statement': { input: SupplierStatementInput; output: SupplierStatement }
  'suppliers:print-payment-voucher': {
    input: { supplierPaymentId: number }
    output: PrintJobResult
  }
  'suppliers:print-statement': { input: SupplierStatementInput; output: PrintJobResult }
  'suppliers:print-payment-voucher-a4': {
    input: { supplierPaymentId: number } & SaveAsPdf
    output: InvoicePrintJobResult
  }
  'suppliers:print-statement-a4': {
    input: SupplierStatementInput & SaveAsPdf
    output: InvoicePrintJobResult
  }
  'purchases:list-orders': { input: PurchaseOrderListFilter; output: PurchaseOrderListPage }
  'purchases:get-order': { input: { purchaseOrderId: number }; output: PurchaseOrderDetail }
  'purchases:save-order': { input: PurchaseOrderInput; output: PurchaseOrderDetail }
  'purchases:confirm-order': { input: { purchaseOrderId: number }; output: PurchaseOrderDetail }
  'purchases:cancel-order': { input: PurchaseOrderCancelInput; output: PurchaseOrderDetail }
  'purchases:close-order': { input: { purchaseOrderId: number }; output: PurchaseOrderDetail }
  'purchases:delete-order': { input: { purchaseOrderId: number }; output: void }
  'purchases:list-receipts': { input: GoodsReceiptListFilter; output: GoodsReceiptListPage }
  'purchases:get-receipt': { input: { goodsReceiptId: number }; output: GoodsReceiptDetail }
  'purchases:save-receipt': { input: GoodsReceiptInput; output: GoodsReceiptDetail }
  'purchases:post-receipt': { input: GoodsReceiptPostInput; output: GoodsReceiptDetail }
  'purchases:delete-receipt': { input: { goodsReceiptId: number }; output: void }
  'purchases:cost-history': {
    input: { variantId: number; limit?: number | undefined }
    output: CostHistory
  }
  'expenses:list-categories': { input: void; output: ExpenseCategorySummary[] }
  'expenses:create-category': { input: { name: string }; output: ExpenseCategorySummary }
  'expenses:rename-category': {
    input: { expenseCategoryId: number; name: string }
    output: ExpenseCategorySummary
  }
  'expenses:set-category-active': {
    input: { expenseCategoryId: number; active: boolean }
    output: ExpenseCategorySummary
  }
  'expenses:list': { input: ExpenseListFilter; output: ExpenseListPage }
  'expenses:create': { input: ExpenseInput; output: ExpenseSummary }
  'expenses:update': { input: ExpenseUpdate; output: ExpenseSummary }
  'expenses:set-voided': { input: { expenseId: number; voided: boolean }; output: ExpenseSummary }
  'customers:list': { input: CustomerListFilter; output: CustomerListPage }
  'customers:create': { input: CustomerInput; output: CustomerSummary }
  'customers:update': { input: CustomerUpdate; output: CustomerSummary }
  'customers:set-active': {
    input: { customerId: number; active: boolean }
    output: CustomerSummary
  }
  'customers:set-credit': { input: CustomerCreditInput; output: CustomerSummary }
  'customers:record-repayment': { input: CustomerReceiptInput; output: CustomerReceiptResult }
  'customers:list-repayments': {
    input: CustomerReceiptListFilter
    output: CustomerReceiptListPage
  }
  'customers:get-repayment': {
    input: { customerReceiptId: number }
    output: CustomerReceiptDetail
  }
  'customers:list-invoices': { input: CustomerInvoiceListFilter; output: CustomerInvoice[] }
  'customers:set-repayment-allocations': {
    input: CustomerReceiptAllocationUpdate
    output: CustomerReceiptDetail
  }
  'customers:reverse-repayment': {
    input: CustomerReceiptReversalInput
    output: CustomerReceiptResult
  }
  'customers:get-statement': { input: CustomerStatementInput; output: CustomerStatement }
  'customers:print-statement': { input: CustomerStatementInput; output: PrintJobResult }
  'customers:print-statement-a4': {
    input: CustomerStatementInput & SaveAsPdf
    output: InvoicePrintJobResult
  }
  'customers:print-repayment-receipt': {
    input: { customerReceiptId: number }
    output: PrintJobResult
  }
  'customers:print-repayment-receipt-a4': {
    input: { customerReceiptId: number } & SaveAsPdf
    output: InvoicePrintJobResult
  }
  'customers:get-credit-status': {
    input: { customerId: number }
    output: CustomerCreditStatus
  }
  'customers:get-opening-balance': {
    input: { customerId: number }
    output: CustomerOpeningBalance | null
  }
  'customers:set-opening-balance': {
    input: CustomerOpeningBalanceInput
    output: CustomerOpeningBalance
  }
  'customers:reverse-opening-balance': { input: CustomerOpeningBalanceReversal; output: void }
  'credit:get-settings': { input: void; output: CreditSettings }
  'credit:set-settings': { input: CreditSettings; output: CreditSettings }
  'customers:purchases': {
    input: { customerId: number; offset?: number | undefined; limit?: number | undefined }
    output: CustomerPurchasePage
  }
  'returns:get-policy': { input: void; output: ReturnPolicy }
  'returns:set-policy': { input: ReturnPolicy; output: ReturnPolicy }
  'returns:find-sale': { input: { invoiceNumber: string }; output: ReturnableSale | null }
  'returns:create': { input: ReturnInput; output: ReturnDetail }
  'returns:list': { input: ReturnListFilter; output: ReturnListPage }
  'returns:get': { input: { saleReturnId: number }; output: ReturnDetail }
  'returns:preview-receipt': { input: ReturnReceiptInput; output: ReturnReceiptPreview }
  'returns:print-receipt': { input: ReturnReceiptPrintInput; output: PrintJobResult }
  'returns:preview-credit-note': { input: CreditNoteInput; output: CreditNotePreview }
  'returns:print-credit-note': { input: CreditNotePrintInput; output: InvoicePrintJobResult }
  'returns:create-no-invoice': { input: NoInvoiceReturnInput; output: NoInvoiceReturnDetail }
  'returns:get-no-invoice': { input: { noInvoiceReturnId: number }; output: NoInvoiceReturnDetail }
  'returns:list-no-invoice': { input: ReturnListFilter; output: NoInvoiceReturnListPage }
  'returns:print-no-invoice-receipt': {
    input: {
      noInvoiceReturnId: number
      isReprint?: boolean | undefined
      overrideId?: string | undefined
    }
    output: PrintJobResult
  }
  'returns:list-reasons': { input: void; output: ReturnReason[] }
  'returns:create-reason': { input: { name: string }; output: ReturnReason }
  'returns:update-reason': {
    input: { returnReasonCode: string; name: string }
    output: ReturnReason
  }
  'returns:set-reason-active': {
    input: { returnReasonCode: string; active: boolean }
    output: ReturnReason
  }
  'exchanges:create': { input: ExchangeInput; output: ExchangeDetail }
  'exchanges:find': {
    input: { saleReturnId?: number | undefined; saleId?: number | undefined }
    output: ExchangeLink | null
  }
  'prices:resolve': { input: ResolvePricesInput; output: ResolvedLinePrice[] }
  'price-lists:assign': {
    input: { customerId: number; priceListId: number | null }
    output: CustomerSummary
  }
  'price-lists:list': { input: void; output: PriceList[] }
  'price-lists:create': { input: { name: string }; output: PriceList }
  'price-lists:rename': { input: { priceListId: number; name: string }; output: PriceList }
  'price-lists:set-archived': {
    input: { priceListId: number; archived: boolean }
    output: PriceList
  }
  'price-lists:items': { input: PriceListItemFilter; output: PriceListItemPage }
  'price-lists:add-item': { input: PriceListItemInput; output: PriceListItem }
  'price-lists:set-quantity-prices': { input: QuantityPricesInput; output: PriceListItem[] }
  'price-lists:schedule': { input: SchedulePriceInput; output: PriceListItem }
  'price-lists:history': { input: { variantId: number }; output: PriceHistoryEntry[] }
  'offers:list': { input: { includeArchived?: boolean | undefined }; output: Offer[] }
  'offers:create': { input: OfferInput; output: Offer }
  'offers:update': { input: OfferInput & { offerId: number }; output: Offer }
  'offers:set-archived': { input: { offerId: number; archived: boolean }; output: Offer }
  'price-lists:update-item': { input: PriceListItemUpdate; output: PriceListItem }
  'price-lists:remove-item': { input: { priceListItemId: number }; output: void }
  'price-lists:bulk-set': { input: PriceListBulkInput; output: PriceListBulkResult }
  'price-lists:import-template': { input: void; output: ProductImportTemplate }
  'price-lists:import-preview': { input: PriceListImportInput; output: PriceListImportPreview }
  'price-lists:import-commit': {
    input: PriceListImportInput
    output: PriceListImportCommitResult
  }
  'reports:sales': { input: { from: string; to: string }; output: SalesReport }
  'reports:top-products': {
    input: { from: string; to: string; rankBy: TopProductRank; limit?: number | undefined }
    output: TopProductsReport
  }
  'reports:stock': { input: StockReportFilter; output: StockReport }
  'reports:stock-movements': { input: StockMovementsFilter; output: StockMovementsReport }
  'reports:purchases': { input: PurchasesReportFilter; output: PurchasesReport }
  'reports:expenses': { input: { from: string; to: string }; output: ExpensesReport }
  'reports:returns': { input: ReturnsReportFilter; output: ReturnsReport }
  'reports:credit-reminders': {
    input: { olderThanDays: number }
    output: CreditRemindersReport
  }
  'reports:sales-by': {
    input: { by: SalesBreakdownDimension; from: string; to: string }
    output: SalesBreakdownReport
  }
  'reports:collections': { input: { from: string; to: string }; output: CollectionsReport }
  'reports:discounts': { input: { from: string; to: string }; output: DiscountReport }
  'reports:stock-detail': { input: StockDetailFilter; output: StockDetailReport }
  'reports:party-items': { input: PartyItemsFilter; output: PartyItemsReport }
  'reports:profit': { input: { from: string; to: string }; output: ProfitReport }
  'reports:day-book': { input: { from: string; to: string }; output: DayBookReport }
  'reports:profit-and-loss': { input: { from: string; to: string }; output: ProfitAndLossReport }
  'reports:sale-profit': { input: { saleId: number }; output: SaleProfit }
  'reports:receivables': { input: void; output: ReceivablesReport }
  'reports:payables': { input: void; output: PayablesReport }
  'reports:export': { input: ReportExportRequest; output: ReportExportResult }
  'reports:export-as': {
    input: { request: ReportExportRequest; format: 'xlsx' | 'pdf' }
    output: ReportExportResult
  }
  'reports:sales-by-hour': { input: { from: string; to: string }; output: SalesByHourReport }
  'reports:gst-summary': { input: { from: string; to: string }; output: GstSummary }
  'reports:gst-export': { input: { from: string; to: string }; output: ReportExportResult }
  'backup:get-status': { input: void; output: BackupStatus }
  'backup:set-config': { input: BackupConfig; output: BackupStatus }
  'backup:pick-folder': { input: void; output: string | null }
  'backup:pick-file': { input: void; output: string | null }
  'backup:create': {
    input: { destinationDir?: string | null | undefined }
    output: BackupRunSummary
  }
  'backup:validate': { input: { filePath: string }; output: BackupValidationResult }
  'backup:restore': { input: BackupRestoreInput; output: BackupRestoreResult }
  'import:products-template': { input: void; output: ProductImportTemplate }
  'import:products-preview': { input: ProductImportInput; output: ProductImportPreview }
  'import:products-commit': { input: ProductImportInput; output: ProductImportCommitResult }
  'import:customers-template': { input: void; output: ProductImportTemplate }
  'import:customers-preview': { input: CustomerImportInput; output: CustomerImportPreview }
  'import:customers-commit': { input: CustomerImportInput; output: CustomerImportCommitResult }
  'serials:get-settings': { input: { productId: number }; output: SerialSettings }
  'serials:set-tracking': { input: SetSerialTracking; output: SerialSettings }
  'serials:tracked-variants': { input: { variantIds: number[] }; output: number[] }
  'serials:enable-tracking': { input: EnableSerialTrackingInput; output: SerialSettings }
  'serials:find-for-sale': { input: { text: string }; output: SaleSerialMatch[] }
  'serials:correct': { input: CorrectSerialInput; output: CorrectedSerial }
  'serials:lookup': { input: { query: string }; output: SerialLookupResult }
  'serials:customer-devices': { input: { customerId: number }; output: CustomerDevice[] }
  'reports:devices-in-stock': { input: DevicesInStockFilter; output: DevicesInStockReport }
  'reports:warranty': { input: WarrantyReportFilter; output: WarrantyReport }
  'reports:open-claims': { input: void; output: OpenClaimsReport }
  'reports:open-documents': { input: void; output: OpenDocumentsReport }
  'reports:devices-sold': { input: DevicesSoldFilter; output: DevicesSoldReport }
  'serials:import-preview': { input: SerialImportInput; output: SerialImportPreview }
  'serials:import-commit': { input: SerialImportInput; output: SerialImportResult }
  'warranty:open': { input: OpenWarrantyClaimInput; output: WarrantyClaim }
  'warranty:send': { input: SendWarrantyClaimInput; output: WarrantyClaim }
  'warranty:repaired': { input: WarrantyClaimStepInput; output: WarrantyClaim }
  'warranty:replace': { input: ReplaceWarrantyClaimInput; output: WarrantyClaim }
  'warranty:reject': { input: WarrantyClaimStepInput; output: WarrantyClaim }
  'warranty:hand-back': { input: WarrantyClaimStepInput; output: WarrantyClaim }
  'warranty:cancel': { input: WarrantyClaimStepInput; output: WarrantyClaim }
  'warranty:get': { input: { claimId: number }; output: WarrantyClaim }
  'warranty:list': { input: WarrantyClaimFilter; output: WarrantyClaimList }
  'warranty:print-slip': { input: { claimId: number }; output: PrintJobResult }
  'warranty:print-slip-a4': {
    input: { claimId: number } & SaveAsPdf
    output: InvoicePrintJobResult
  }
}

export type IpcChannel = keyof IpcContract
export type IpcInput<C extends IpcChannel> = IpcContract[C]['input']
export type IpcOutput<C extends IpcChannel> = IpcContract[C]['output']

/** Arguments after the channel name: none for `void` inputs, otherwise exactly one. */
export type IpcArgs<C extends IpcChannel> = IpcInput<C> extends void ? [] : [input: IpcInput<C>]

// A record keyed by IpcChannel makes the compiler reject a missing or extra channel.
const channelRegistry: Record<IpcChannel, true> = {
  'app:get-info': true,
  'app:get-startup-status': true,
  'licence:get-status': true,
  'licence:activate': true,
  'licence:apply-code': true,
  'licence:refresh': true,
  'update:get-status': true,
  'update:check': true,
  'update:download': true,
  'update:install': true,
  'log:write': true,
  'auth:get-state': true,
  'auth:sign-in': true,
  'auth:sign-out': true,
  'auth:lock': true,
  'auth:unlock': true,
  'auth:change-password': true,
  'auth:approve-override': true,
  'auth:reset-with-recovery-key': true,
  'auth:get-help-request': true,
  'auth:reset-with-help-code': true,
  'auth:get-recovery-key-status': true,
  'auth:create-recovery-key': true,
  'users:list': true,
  'users:list-roles': true,
  'users:create': true,
  'users:update': true,
  'users:set-active': true,
  'users:reset-password': true,
  'setup:get-options': true,
  'setup:complete': true,
  'setup:complete-store': true,
  'sample:load': true,
  'sample:get-status': true,
  'sample:start-real-shop': true,
  'store:get-profile': true,
  'store:update': true,
  'connectivity:get-status': true,
  'modules:list': true,
  'modules:set-enabled': true,
  'audit:list': true,
  'audit:filter-options': true,
  'catalog:list-categories': true,
  'catalog:create-category': true,
  'catalog:rename-category': true,
  'catalog:set-category-active': true,
  'catalog:list-units': true,
  'catalog:create-unit': true,
  'catalog:rename-unit': true,
  'catalog:list-fields': true,
  'catalog:create-field': true,
  'catalog:rename-field': true,
  'catalog:set-field-active': true,
  'tax:list-classes': true,
  'tax:create-class': true,
  'tax:update-class': true,
  'tax:set-class-active': true,
  'pricing:get-settings': true,
  'pricing:update-policy': true,
  'products:list': true,
  'products:bulk-list': true,
  'products:bulk-update': true,
  'products:get': true,
  'products:create': true,
  'products:update': true,
  'products:add-variant': true,
  'products:update-variant': true,
  'products:set-active': true,
  'products:set-variant-active': true,
  'products:bulk-set-active': true,
  'products:link-pack': true,
  'products:unlink-pack': true,
  'products:find-by-barcode': true,
  'products:search': true,
  'inventory:list-reasons': true,
  'inventory:list': true,
  'inventory:movements': true,
  'inventory:adjust': true,
  'inventory:reconcile': true,
  'inventory:list-adjustments': true,
  'payments:list-methods': true,
  'payments:create-method': true,
  'payments:update-method': true,
  'payments:set-method-active': true,
  'sales:checkout': true,
  'sales:list': true,
  'sales:get': true,
  'sales:find-by-invoice': true,
  'sales:void': true,
  'sales:hold': true,
  'sales:list-held': true,
  'sales:preview-supply': true,
  'sales:last-prices': true,
  'sales:list-series': true,
  'sales:save-series': true,
  'sales:set-standard-yearly': true,
  'documents:create': true,
  'documents:update': true,
  'documents:cancel': true,
  'documents:get': true,
  'documents:list': true,
  'documents:record-advance': true,
  'documents:of-sale': true,
  'share:compose': true,
  'share:open': true,
  'share:get-templates': true,
  'share:set-templates': true,
  'documents:preview-a4': true,
  'documents:print-a4': true,
  'sales:resume-held': true,
  'sales:discard-held': true,
  'printers:list': true,
  'printers:get-config': true,
  'printers:set-config': true,
  'printers:test-print': true,
  'printers:get-invoice-config': true,
  'printers:set-invoice-config': true,
  'printers:test-invoice-print': true,
  'printers:get-label-config': true,
  'printers:set-label-config': true,
  'printers:get-a4-extras': true,
  'printers:set-a4-extras': true,
  'invoices:get-logo': true,
  'invoices:set-logo': true,
  'invoices:preview': true,
  'invoices:print': true,
  'receipts:preview': true,
  'receipts:print': true,
  'labels:preview': true,
  'labels:print': true,
  'grocery:get-weigh-barcode': true,
  'grocery:set-weigh-barcode': true,
  'suppliers:list': true,
  'suppliers:create': true,
  'suppliers:update': true,
  'suppliers:set-active': true,
  'suppliers:get-opening-balance': true,
  'suppliers:set-opening-balance': true,
  'suppliers:reverse-opening-balance': true,
  'suppliers:record-payment': true,
  'suppliers:list-payments': true,
  'suppliers:get-payment': true,
  'suppliers:list-bills': true,
  'suppliers:set-payment-allocations': true,
  'suppliers:reverse-payment': true,
  'suppliers:list-returnable': true,
  'suppliers:record-return': true,
  'suppliers:record-credit-note': true,
  'suppliers:list-credit-notes': true,
  'suppliers:get-credit-note': true,
  'suppliers:set-credit-note-allocations': true,
  'suppliers:reverse-credit-note': true,
  'suppliers:get-statement': true,
  'suppliers:print-payment-voucher': true,
  'suppliers:print-statement': true,
  'suppliers:print-payment-voucher-a4': true,
  'suppliers:print-statement-a4': true,
  'purchases:list-orders': true,
  'purchases:get-order': true,
  'purchases:save-order': true,
  'purchases:confirm-order': true,
  'purchases:cancel-order': true,
  'purchases:close-order': true,
  'purchases:delete-order': true,
  'purchases:list-receipts': true,
  'purchases:get-receipt': true,
  'purchases:save-receipt': true,
  'purchases:post-receipt': true,
  'purchases:delete-receipt': true,
  'purchases:cost-history': true,
  'expenses:list-categories': true,
  'expenses:create-category': true,
  'expenses:rename-category': true,
  'expenses:set-category-active': true,
  'expenses:list': true,
  'expenses:create': true,
  'expenses:update': true,
  'expenses:set-voided': true,
  'customers:list': true,
  'customers:create': true,
  'customers:update': true,
  'customers:set-active': true,
  'customers:purchases': true,
  'customers:set-credit': true,
  'customers:record-repayment': true,
  'customers:list-repayments': true,
  'customers:get-repayment': true,
  'customers:list-invoices': true,
  'customers:set-repayment-allocations': true,
  'customers:reverse-repayment': true,
  'customers:get-credit-status': true,
  'customers:get-statement': true,
  'customers:print-statement': true,
  'customers:print-statement-a4': true,
  'customers:print-repayment-receipt': true,
  'customers:print-repayment-receipt-a4': true,
  'customers:get-opening-balance': true,
  'customers:set-opening-balance': true,
  'customers:reverse-opening-balance': true,
  'credit:get-settings': true,
  'credit:set-settings': true,
  'returns:get-policy': true,
  'returns:set-policy': true,
  'returns:find-sale': true,
  'returns:create': true,
  'returns:list': true,
  'returns:get': true,
  'returns:preview-receipt': true,
  'returns:print-receipt': true,
  'returns:preview-credit-note': true,
  'returns:print-credit-note': true,
  'returns:create-no-invoice': true,
  'returns:get-no-invoice': true,
  'returns:list-no-invoice': true,
  'returns:print-no-invoice-receipt': true,
  'returns:list-reasons': true,
  'returns:create-reason': true,
  'returns:update-reason': true,
  'returns:set-reason-active': true,
  'exchanges:create': true,
  'exchanges:find': true,
  'prices:resolve': true,
  'price-lists:assign': true,
  'price-lists:list': true,
  'price-lists:create': true,
  'price-lists:rename': true,
  'price-lists:set-archived': true,
  'price-lists:items': true,
  'price-lists:add-item': true,
  'price-lists:set-quantity-prices': true,
  'price-lists:schedule': true,
  'price-lists:history': true,
  'offers:list': true,
  'offers:create': true,
  'offers:update': true,
  'offers:set-archived': true,
  'price-lists:update-item': true,
  'price-lists:remove-item': true,
  'price-lists:bulk-set': true,
  'price-lists:import-template': true,
  'price-lists:import-preview': true,
  'price-lists:import-commit': true,
  'reports:sales': true,
  'reports:top-products': true,
  'reports:stock': true,
  'reports:stock-movements': true,
  'reports:purchases': true,
  'reports:expenses': true,
  'reports:returns': true,
  'reports:credit-reminders': true,
  'reports:sales-by': true,
  'reports:collections': true,
  'reports:discounts': true,
  'reports:stock-detail': true,
  'reports:party-items': true,
  'reports:profit': true,
  'reports:day-book': true,
  'reports:profit-and-loss': true,
  'reports:sale-profit': true,
  'reports:receivables': true,
  'reports:payables': true,
  'reports:export': true,
  'reports:export-as': true,
  'reports:sales-by-hour': true,
  'reports:gst-summary': true,
  'reports:gst-export': true,
  'backup:get-status': true,
  'backup:set-config': true,
  'backup:pick-folder': true,
  'backup:pick-file': true,
  'backup:create': true,
  'backup:validate': true,
  'backup:restore': true,
  'import:products-template': true,
  'import:products-preview': true,
  'import:products-commit': true,
  'import:customers-template': true,
  'import:customers-preview': true,
  'import:customers-commit': true,
  'serials:get-settings': true,
  'serials:set-tracking': true,
  'serials:tracked-variants': true,
  'serials:enable-tracking': true,
  'serials:find-for-sale': true,
  'serials:correct': true,
  'serials:lookup': true,
  'serials:customer-devices': true,
  'reports:devices-in-stock': true,
  'reports:warranty': true,
  'reports:open-claims': true,
  'reports:open-documents': true,
  'reports:devices-sold': true,
  'serials:import-preview': true,
  'serials:import-commit': true,
  'warranty:open': true,
  'warranty:send': true,
  'warranty:repaired': true,
  'warranty:replace': true,
  'warranty:reject': true,
  'warranty:hand-back': true,
  'warranty:cancel': true,
  'warranty:get': true,
  'warranty:list': true,
  'warranty:print-slip': true,
  'warranty:print-slip-a4': true
}

export const IPC_CHANNELS = Object.keys(channelRegistry) as IpcChannel[]

/**
 * Events the main process pushes to the renderer (main → renderer). The
 * renderer can only listen to these, never send them.
 */
export interface IpcEvents {
  'connectivity:changed': ConnectivityStatus
  'update:changed': UpdateStatus
}

export type IpcEvent = keyof IpcEvents

const eventRegistry: Record<IpcEvent, true> = {
  'connectivity:changed': true,
  'update:changed': true
}

export const IPC_EVENTS = Object.keys(eventRegistry) as IpcEvent[]

/** The API the preload script exposes on `window.storepro`. */
export interface StoreProBridge {
  invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResult<IpcOutput<C>>>
  /** Listen to an event from the main process. Returns a function that stops listening. */
  on<E extends IpcEvent>(event: E, listener: (payload: IpcEvents[E]) => void): () => void
}
