import type {
  AdjustmentReason,
  AuthState,
  IpcChannel,
  IpcEvent,
  IpcEvents,
  IpcInput,
  IpcOutput,
  PaymentMethodInfo,
  RoleSummary,
  SessionUser,
  SetupOptions,
  StoreProfile,
  StoreProBridge,
  TaxClassSummary,
  UnitInfo
} from '@shared/ipc/contract'
import { AppError, type IpcResult } from '@shared/ipc/errors'
import { PERMISSION_CODES, type PermissionCode } from '@shared/permissions'
import { MODULES } from '@shared/modules'
import { TEST_STORE } from '@shared/test/stores'

export const ADMIN: SessionUser = {
  userId: 1,
  username: 'owner',
  displayName: 'Ravi Kumar',
  roleCode: 'administrator',
  roleName: 'Administrator',
  mustChangePassword: false,
  permissions: [...PERMISSION_CODES]
}

/** What the seeded roles allow (migration 0003), for tests that sign in as someone else. */
export const ROLE_PERMISSIONS = {
  administrator: [...PERMISSION_CODES],
  manager: PERMISSION_CODES.filter(
    (code) => !['settings.edit', 'backup.restore', 'data.import'].includes(code)
  ),
  cashier: [
    'sale.create',
    'sale.view',
    'discount.apply',
    'customer.view',
    'customer.manage',
    'product.view',
    'inventory.view',
    // Release 1.1 (migration 0008): cashiers sell on credit and take repayments.
    'credit.sell',
    'credit.collect',
    // Phase C (migration 0029): a cashier may make quotations.
    'quote.manage'
  ],
  inventory_operator: [
    'product.view',
    'product.manage',
    'inventory.view',
    'stock.adjust',
    'purchase.view',
    'purchase.manage',
    'supplier.view',
    'supplier.manage'
  ]
} satisfies Record<SessionUser['roleCode'], PermissionCode[]>

export const ROLES: RoleSummary[] = (
  [
    ['administrator', 'Administrator'],
    ['manager', 'Manager'],
    ['cashier', 'Cashier'],
    ['inventory_operator', 'Inventory operator']
  ] as const
).map(([roleCode, name]) => ({ roleCode, name, permissions: [...ROLE_PERMISSIONS[roleCode]] }))

/** A signed-in user with the given role and that role's permissions. */
export function userWithRole(
  roleCode: SessionUser['roleCode'],
  overrides: Partial<SessionUser> = {}
): SessionUser {
  return {
    ...ADMIN,
    userId: 2,
    username: roleCode.replace('_', '-'),
    displayName: 'Meena Sundar',
    roleCode,
    roleName: ROLES.find((role) => role.roleCode === roleCode)?.name ?? roleCode,
    permissions: [...ROLE_PERMISSIONS[roleCode]],
    ...overrides
  }
}

/** The set-up store every renderer test starts with. */
export const STORE: StoreProfile = {
  ...TEST_STORE,
  currency: { currencyCode: 'INR', name: 'Indian rupee', symbol: '₹', minorUnits: 2 },
  businessTypeName: 'Grocery / retail',
  enabledModules: ['grocery'],
  setUpAt: Date.UTC(2026, 9, 1, 4, 30),
  updatedAt: Date.UTC(2026, 9, 1, 4, 30)
}

export const SETUP_OPTIONS: SetupOptions = {
  currencies: [
    { currencyCode: 'INR', name: 'Indian rupee', symbol: '₹', minorUnits: 2 },
    { currencyCode: 'USD', name: 'US dollar', symbol: '$', minorUnits: 2 },
    { currencyCode: 'AED', name: 'UAE dirham', symbol: 'AED', minorUnits: 2 }
  ],
  businessTypes: [
    { businessTypeCode: 'grocery', name: 'Grocery / retail', available: true },
    { businessTypeCode: 'restaurant', name: 'Restaurant', available: false }
  ]
}

export const UNITS: UnitInfo[] = [
  { unitCode: 'pcs', name: 'Pieces', allowsFraction: false, inUse: false },
  { unitCode: 'kg', name: 'Kilograms', allowsFraction: true, inUse: false }
]

export const TAX_CLASSES: TaxClassSummary[] = [
  {
    taxClassId: 1,
    name: 'GST 0% (exempt)',
    rateBp: 0,
    cessRateBp: 0,
    active: true,
    productCount: 0
  },
  { taxClassId: 2, name: 'GST 5%', rateBp: 500, cessRateBp: 0, active: true, productCount: 0 },
  { taxClassId: 3, name: 'GST 18%', rateBp: 1800, cessRateBp: 0, active: true, productCount: 0 }
]

export const ADJUSTMENT_REASONS: AdjustmentReason[] = [
  { adjustmentReasonCode: 'opening_stock', name: 'Opening stock' },
  { adjustmentReasonCode: 'count_correction', name: 'Stock count correction' },
  { adjustmentReasonCode: 'damage', name: 'Damaged' },
  { adjustmentReasonCode: 'expiry', name: 'Expired' },
  { adjustmentReasonCode: 'theft_loss', name: 'Theft or loss' },
  { adjustmentReasonCode: 'other', name: 'Other' }
]

export const PAYMENT_METHODS: PaymentMethodInfo[] = [
  {
    paymentMethodId: 1,
    methodCode: 'cash',
    name: 'Cash',
    kind: 'cash',
    sortOrder: 1,
    active: true,
    inUse: false
  },
  {
    paymentMethodId: 2,
    methodCode: 'upi',
    name: 'UPI',
    kind: 'upi',
    sortOrder: 2,
    active: true,
    inUse: false
  },
  {
    paymentMethodId: 3,
    methodCode: 'card',
    name: 'Card',
    kind: 'card',
    sortOrder: 3,
    active: true,
    inUse: false
  },
  // M17-07: the built-in "On account" method, which the real channel lists too.
  {
    paymentMethodId: 9,
    methodCode: 'on_account',
    name: 'On account',
    kind: 'credit',
    sortOrder: 4,
    active: true,
    inUse: false
  }
]

type Handler<C extends IpcChannel> = (input: IpcInput<C>) => IpcOutput<C> | Promise<IpcOutput<C>>
type Handlers = { [C in IpcChannel]?: Handler<C> }

/**
 * A stand-in for the main process in renderer tests. Defaults to a signed-in
 * administrator; tests override channels with `fakeBackend.on(...)`. A
 * handler that throws an AppError produces the same failure envelope the real
 * service host sends.
 */
class FakeBackend {
  authState: AuthState = { status: 'signed-in', user: ADMIN }
  calls: { channel: IpcChannel; input: unknown }[] = []
  private handlers: Handlers = {}

  reset(): void {
    this.authState = { status: 'signed-in', user: ADMIN }
    this.calls = []
    this.handlers = {}
    this.listeners.clear()
  }

  on<C extends IpcChannel>(channel: C, handler: Handler<C>): void {
    ;(this.handlers as Record<string, unknown>)[channel] = handler
  }

  /** Push an event as the main process would (main → renderer). */
  emit<E extends IpcEvent>(event: E, payload: IpcEvents[E]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(payload)
  }

  callsTo(channel: IpcChannel): unknown[] {
    return this.calls.filter((call) => call.channel === channel).map((call) => call.input)
  }

  readonly bridge: StoreProBridge = {
    invoke: (async (channel: IpcChannel, input?: unknown): Promise<IpcResult<unknown>> => {
      this.calls.push({ channel, input })
      try {
        const handler = (
          this.handlers as Record<string, ((input: unknown) => unknown) | undefined>
        )[channel]
        const data = handler ? await handler(input) : this.defaultResponse(channel)
        return { ok: true, data }
      } catch (error) {
        if (error instanceof AppError) return { ok: false, error: error.toPayload() }
        throw error
      }
    }) as StoreProBridge['invoke'],
    on: ((event: IpcEvent, listener: (payload: unknown) => void) => {
      const listeners = this.listeners.get(event) ?? new Set()
      listeners.add(listener)
      this.listeners.set(event, listeners)
      return () => listeners.delete(listener)
    }) as StoreProBridge['on']
  }

  private listeners = new Map<IpcEvent, Set<(payload: unknown) => void>>()

  private defaultResponse(channel: IpcChannel): unknown {
    switch (channel) {
      case 'app:get-info':
        return {
          name: 'StorePro',
          version: '0.1.0-test',
          platform: 'win32',
          arch: 'x64',
          isPackaged: false,
          versions: { electron: '44', chrome: '152', node: '24' }
        }
      case 'update:get-status':
        return {
          phase: 'idle',
          currentVersion: '0.1.0-test',
          latestVersion: null,
          minimumVersion: null,
          required: false,
          notes: '',
          percent: null,
          message: '',
          checkedAt: null
        }
      case 'app:get-startup-status':
        return { recoveredFromUncleanShutdown: false, previousSessionStartedAt: null }
      case 'licence:refresh':
      case 'licence:get-status':
        return {
          state: 'active',
          plan: 'paid',
          businessName: 'Test Shop',
          startsAt: 0,
          expiresAt: null,
          daysLeft: null,
          message: 'Licensed.',
          machineCode: 'TEST-MACH-INE0-0000',
          contact: { company: 'Deep Web Studio', phone: '8883666063' }
        }
      case 'sample:get-status':
        return { isSample: false, username: null, password: null }
      case 'auth:get-state':
        return this.authState
      case 'auth:get-recovery-key-status':
        return { available: false, hasKey: false, createdAt: null }
      case 'users:list':
        return []
      case 'users:list-roles':
        return ROLES
      case 'store:get-profile':
        return STORE
      case 'setup:get-options':
        return SETUP_OPTIONS
      case 'connectivity:get-status':
        return { online: true, changedAt: STORE.setUpAt, checkedAt: STORE.setUpAt }
      case 'modules:list':
        return MODULES.map((manifest) => ({
          code: manifest.code,
          name: manifest.name,
          description: manifest.description,
          availability: manifest.availability,
          plannedFor: manifest.plannedFor ?? null,
          enabled: manifest.code === 'grocery',
          enabledAt: manifest.code === 'grocery' ? STORE.setUpAt : null,
          locked:
            manifest.code === 'grocery'
              ? 'Grocery and retail is what this store runs on, so it is always on.'
              : `${manifest.name} isn't in this version of StorePro yet.`
        }))
      case 'audit:list':
        return { entries: [], nextBefore: null }
      case 'audit:filter-options':
        return { actions: [], people: [] }
      case 'catalog:list-categories':
        return []
      case 'catalog:list-units':
        return UNITS
      case 'tax:list-classes':
        return TAX_CLASSES
      case 'returns:list-reasons':
        return [
          ['damaged', 'Damaged'],
          ['wrong_item', 'Wrong item'],
          ['expired', 'Expired'],
          ['changed_mind', 'Changed mind'],
          ['other', 'Other']
        ].map(([returnReasonCode, name], index) => ({
          returnReasonCode,
          name,
          sortOrder: index + 1,
          active: true,
          inUse: false
        }))
      case 'exchanges:find':
        return null
      case 'pricing:get-settings':
        return {
          roundingMinor: 1,
          maxDiscountBp: 1000,
          minMarginBp: 0,
          regime: 'gst',
          pricesIncludeTax: true
        }
      case 'products:list':
        return { items: [], total: 0 }
      case 'products:search':
        return []
      case 'products:find-by-barcode':
        return null
      case 'inventory:list-reasons':
        return ADJUSTMENT_REASONS
      case 'inventory:list':
        return { items: [], total: 0, lowStockCount: 0, outOfStockCount: 0 }
      case 'inventory:list-adjustments':
        return { items: [], total: 0 }
      case 'payments:list-methods':
        return PAYMENT_METHODS
      case 'sales:list':
        return { items: [], total: 0 }
      case 'sales:list-held':
        return []
      case 'sales:find-by-invoice':
        return null
      case 'printers:list':
        return [
          {
            name: 'System Default Printer',
            displayName: 'System Default Printer',
            isDefault: true
          }
        ]
      case 'printers:get-config':
        return {
          printerName: null,
          paperWidthMm: 80,
          printMode: 'driver',
          autoPrintReceipt: false,
          openCashDrawer: false
        }
      case 'printers:set-config':
        return {
          printerName: null,
          paperWidthMm: 80,
          printMode: 'driver',
          autoPrintReceipt: false,
          openCashDrawer: false
        }
      case 'printers:get-invoice-config':
      case 'printers:set-invoice-config':
        return {
          enabled: false,
          printerName: null,
          paperSize: 'A4',
          onlyPrinter: false,
          autoPrintAfterCheckout: 'none'
        }
      case 'invoices:get-logo':
      case 'invoices:set-logo':
        return { dataUrl: null }
      case 'printers:test-invoice-print':
      case 'invoices:print':
        return { printed: true, printerName: 'A4-Laser', paperSize: 'A4' }
      case 'invoices:preview':
        return {
          saleId: 1,
          invoiceNumber: 'INV000001',
          isReprint: false,
          isVoided: false,
          document: {
            title: 'INVOICE',
            isReprint: false,
            isVoided: false,
            store: {
              name: 'Test Store',
              addressLines: [],
              contactLine: '',
              taxIdLabel: 'GSTIN',
              taxId: null,
              headerNote: null
            },
            invoiceNumber: 'INV000001',
            dateText: '7 Dec 2026',
            cashierName: 'Cashier',
            placeOfSupply: null,
            billTo: {
              name: 'Walk-in customer',
              isWalkIn: true,
              addressLines: [],
              phone: null,
              taxId: null
            },
            showTax: false,
            lines: [],
            taxSummary: null,
            pricesIncludeTax: true,
            totals: [],
            amountInWords: '',
            payments: [],
            refunds: [],
            notes: [],
            signatory: 'Test Store'
          },
          html: '<!DOCTYPE html><html><body>A4 invoice</body></html>'
        }
      case 'customers:print-statement-a4':
      case 'customers:print-repayment-receipt-a4':
      case 'suppliers:print-payment-voucher-a4':
      case 'suppliers:print-statement-a4':
      case 'returns:print-credit-note':
        return { printed: true, printerName: 'A4-Laser', paperSize: 'A4' }
      case 'returns:preview-credit-note':
        return {
          returnNumber: 'RET000001',
          isReprint: false,
          document: {
            title: 'CREDIT NOTE',
            isReprint: false,
            store: {
              name: 'Test Store',
              addressLines: [],
              contactLine: '',
              taxIdLabel: 'GSTIN',
              taxId: null,
              headerNote: null
            },
            creditNoteNumber: 'RET000001',
            dateText: '7 Dec 2026',
            againstText: 'INV000001, 7 Dec 2026',
            handledBy: 'Cashier',
            approvedBy: null,
            placeOfSupply: null,
            creditTo: {
              name: 'Walk-in customer',
              isWalkIn: true,
              addressLines: [],
              phone: null,
              taxId: null
            },
            showTax: false,
            lines: [],
            pricesIncludeTax: true,
            totals: [],
            amountInWords: '',
            refunds: [],
            notes: [],
            signatory: 'For Test Store'
          },
          html: '<!DOCTYPE html><html><body>A4 credit note</body></html>'
        }
      case 'printers:test-print':
      case 'receipts:print':
      case 'labels:print':
        return {
          printed: true,
          printerName: null,
          printMode: 'driver',
          paperWidthMm: 80,
          escPosByteLength: null
        }
      case 'receipts:preview':
        return {
          saleId: 1,
          invoiceNumber: 'INV000001',
          paperWidthMm: 80,
          columns: 48,
          isReprint: false,
          isVoided: false,
          lines: ['LAKSHMI STORES', 'Bill: INV000001', 'TOTAL PAYABLE'],
          html: '<pre>LAKSHMI STORES\nBill: INV000001\nTOTAL PAYABLE</pre>'
        }
      case 'labels:preview':
        return {
          variantId: 1,
          title: 'Sample Item',
          storeName: STORE.name,
          codeText: 'ITEM-00001',
          priceText: '₹45.00',
          mrpText: null,
          unitCode: 'pcs',
          packedDate: null,
          copies: 1,
          svgBarcode: '<svg role="img" aria-label="Barcode ITEM-00001"></svg>',
          html: '<div>Sample Item</div>'
        }
      case 'warranty:list':
        return { items: [], total: 0 }
      case 'reports:open-claims':
        return { asOf: '2026-12-09', items: [], byAge: [], byProduct: [], outOfWarranty: 0 }
      case 'grocery:get-weigh-barcode':
      case 'grocery:set-weigh-barcode':
        return {
          enabled: true,
          weightPrefix: '20',
          pricePrefix: '21'
        }
      case 'backup:get-status':
      case 'backup:set-config':
        return {
          config: {
            autoBackupEnabled: true,
            scheduleIntervalHours: 24,
            retentionCount: 30,
            destinationDir: null
          },
          resolvedDestinationDir: 'D:\\StorePro\\backups',
          lastSuccessfulBackup: null,
          lastFailedBackup: null,
          hasUnresolvedFailureAlert: false,
          recentRuns: []
        }
      case 'backup:pick-folder':
      case 'backup:pick-file':
        return null
      case 'import:products-template':
        return {
          filename: 'storepro-products-template.csv',
          csvText: 'product_name,unit_code,selling_price\nRice,pcs,320.00\n',
          columns: [
            {
              header: 'product_name',
              required: true,
              description: 'Product name',
              example: 'Rice'
            }
          ]
        }
      default:
        return undefined
    }
  }
}

export const fakeBackend = new FakeBackend()
