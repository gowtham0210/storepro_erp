import { TEST_STORE } from '@shared/test/stores'
import { describe, expect, it } from 'vitest'
import { IPC_CHANNELS, type IpcArgs, type IpcChannel, type RoleCode } from '@shared/ipc/contract'
import { isPermissionCode } from '@shared/permissions'
import { createTestbed, OWNER } from '../auth/test/testbed'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from './test/realHandlers'

/**
 * M06-06: restricted actions are refused by the main process itself, whatever
 * the renderer sends. Each test calls channels directly, as a tampered-with
 * renderer could.
 */

const PASSWORD = 'till-drawer-77'

const SAMPLE_VARIANT = {
  variantName: null,
  sku: null,
  unitCode: 'pcs',
  sellingPriceMinor: 4500,
  mrpMinor: null,
  costPriceMinor: null,
  reorderLevelMilli: null,
  barcodes: []
}

/** A valid request for every channel. A new channel must add one here, which brings it under these tests. */
const SAMPLE_INPUTS: { [C in IpcChannel]: IpcArgs<C> } = {
  'app:get-info': [],
  'app:get-startup-status': [],
  'licence:get-status': [],
  'licence:activate': [{ businessName: 'Test Shop', phone: '9840012345', email: 'a@b.co' }],
  'licence:apply-code': [{ code: 'not-a-real-licence-code-at-all' }],
  'licence:refresh': [],
  'update:get-status': [],
  'update:check': [],
  'update:download': [],
  'update:install': [{ withoutBackup: false }],
  'log:write': [{ level: 'info', message: 'hello' }],
  'auth:get-state': [],
  'auth:sign-in': [{ username: 'owner', password: 'wrong-password' }],
  'auth:sign-out': [],
  'auth:lock': [],
  'auth:unlock': [{ password: 'wrong-password' }],
  'auth:change-password': [{ currentPassword: 'wrong-password', newPassword: 'brand-new-pass-9' }],
  'auth:approve-override': [{ permission: 'sale.void', username: 'owner', password: 'wrong' }],
  'auth:reset-with-recovery-key': [
    {
      username: 'owner',
      recoveryKey: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA',
      newPassword: 'taken-over-123'
    }
  ],
  'auth:get-help-request': [{ username: 'owner' }],
  'auth:reset-with-help-code': [
    {
      username: 'owner',
      helpCode: 'H1.0.not-a-real-help-code',
      newPassword: 'taken-over-123'
    }
  ],
  'auth:get-recovery-key-status': [],
  'auth:create-recovery-key': [{ currentPassword: 'wrong-password' }],
  'users:list': [],
  'users:list-roles': [],
  'users:create': [
    { username: 'intruder', displayName: 'Intruder', roleCode: 'administrator', password: PASSWORD }
  ],
  'users:update': [{ userId: 1, displayName: 'Hijacked', roleCode: 'cashier' }],
  'users:set-active': [{ userId: 1, active: false }],
  'users:reset-password': [{ userId: 1, newPassword: 'taken-over-123' }],
  'audit:list': [{ person: 1 }],
  'audit:filter-options': [],
  'setup:get-options': [],
  'setup:complete': [
    {
      store: TEST_STORE,
      administrator: { username: 'second', displayName: 'Second', password: PASSWORD }
    }
  ],
  'setup:complete-store': [TEST_STORE],
  'sample:load': [],
  'sample:get-status': [],
  'sample:start-real-shop': [],
  'store:get-profile': [],
  'store:update': [{ ...TEST_STORE, name: 'Hijacked Stores' }],
  'modules:list': [],
  'modules:set-enabled': [{ code: 'grocery', enabled: false }],
  'connectivity:get-status': [],
  'catalog:list-categories': [],
  'catalog:create-category': [{ name: 'Snacks' }],
  'catalog:rename-category': [{ categoryId: 1, name: 'Renamed' }],
  'catalog:set-category-active': [{ categoryId: 1, active: false }],
  'catalog:list-units': [],
  'catalog:create-unit': [{ unitCode: 'tray', name: 'Trays', allowsFraction: false }],
  'catalog:rename-unit': [{ unitCode: 'pcs', name: 'Units' }],
  'catalog:list-fields': [],
  'catalog:create-field': [{ name: 'Brand' }],
  'catalog:rename-field': [{ productFieldId: 1, name: 'Make' }],
  'catalog:set-field-active': [{ productFieldId: 1, active: false }],
  'tax:list-classes': [],
  'tax:create-class': [{ name: 'GST 99%', rateBp: 9900, cessRateBp: 0 }],
  'tax:update-class': [{ taxClassId: 1, name: 'GST 0%', rateBp: 9000, cessRateBp: 0 }],
  'tax:set-class-active': [{ taxClassId: 1, active: false }],
  'pricing:get-settings': [],
  'pricing:update-policy': [{ roundingMinor: 1, maxDiscountBp: 10_000, minMarginBp: 0 }],
  'products:list': [{}],
  'products:bulk-list': [{}],
  'products:bulk-update': [{ items: [{ variantId: 1, sellingPriceMinor: 100 }] }],
  'products:get': [{ productId: 1 }],
  'products:create': [
    {
      name: 'Rogue product',
      categoryId: null,
      taxClassId: 1,
      hsnCode: null,
      tracksInventory: true,
      variants: [SAMPLE_VARIANT]
    }
  ],
  'products:update': [
    {
      productId: 1,
      name: 'Hijacked',
      categoryId: null,
      taxClassId: 1,
      hsnCode: null,
      tracksInventory: true
    }
  ],
  'products:add-variant': [{ productId: 1, ...SAMPLE_VARIANT, variantName: '5 kg' }],
  'products:update-variant': [{ variantId: 1, ...SAMPLE_VARIANT, sellingPriceMinor: 1 }],
  'products:set-active': [{ productId: 1, active: false }],
  'products:set-variant-active': [{ variantId: 1, active: false }],
  'products:bulk-set-active': [{ variantIds: [1], active: false }],
  'products:link-pack': [{ variantId: 1, stockVariantId: 2, factorMilli: 12_000 }],
  'products:unlink-pack': [{ variantId: 1 }],
  'products:find-by-barcode': [{ barcode: '8901234567890' }],
  'products:search': [{ query: 'rice' }],
  'inventory:list-reasons': [],
  'inventory:list': [{}],
  'inventory:movements': [{ variantId: 1 }],
  'inventory:adjust': [
    {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: 1, quantityDeltaMilli: 1000 }]
    }
  ],
  'inventory:reconcile': [
    {
      notes: null,
      items: [{ variantId: 1, countedMilli: 1000 }]
    }
  ],
  'inventory:list-adjustments': [{}],
  'payments:list-methods': [],
  'payments:create-method': [{ methodCode: 'wallet', name: 'Wallet', kind: 'other' }],
  'payments:update-method': [{ paymentMethodId: 1, name: 'Cash', kind: 'cash' }],
  'payments:set-method-active': [{ paymentMethodId: 1, active: false }],
  'sales:checkout': [
    {
      checkoutKey: 'checkout-key-001',
      lines: [{ variantId: 1, quantityMilli: 1000, unitPriceMinor: 4500 }],
      payments: [{ paymentMethodId: 1, amountMinor: 4500 }]
    }
  ],
  'sales:list': [{}],
  'sales:get': [{ saleId: 1 }],
  'sales:find-by-invoice': [{ invoiceNumber: 'INV-000001' }],
  'sales:void': [{ saleId: 1, reason: 'Duplicate entry' }],
  'sales:hold': [
    {
      label: 'Counter 1',
      items: [{ variantId: 1, quantityMilli: 1000, unitPriceOverrideMinor: 4500 }]
    }
  ],
  'sales:list-held': [],
  'sales:preview-supply': [{ customerId: null }],
  'documents:create': [
    { kind: 'estimate', lines: [{ variantId: 1, quantityMilli: 1000, unitPriceMinor: 4500 }] }
  ],
  'documents:update': [
    { salesDocumentId: 1, lines: [{ variantId: 1, quantityMilli: 1000, unitPriceMinor: 4500 }] }
  ],
  'documents:cancel': [{ salesDocumentId: 1, reason: 'Not needed' }],
  'documents:get': [{ salesDocumentId: 1 }],
  'documents:list': [{ kind: 'estimate' }],
  'documents:record-advance': [
    {
      salesDocumentId: 1,
      requestKey: 'adv-1',
      amountMinor: 1000,
      paymentMethodId: 1,
      reference: null,
      note: null
    }
  ],
  'reports:open-documents': [],
  'documents:of-sale': [{ saleId: 1 }],
  'printers:get-a4-extras': [],
  'printers:set-a4-extras': [
    {
      terms: { invoice: '', estimate: '', sale_order: '', delivery_challan: '' },
      titles: { invoice: '', estimate: '', sale_order: '', delivery_challan: '' },
      signatoryTitle: '',
      signatureImage: null,
      upiId: ''
    }
  ],
  'share:compose': [{ kind: 'invoice', saleId: 1 }],
  'share:open': [
    { via: 'whatsapp', phone: '9840012345', subject: 's', text: 'Hello', label: 'Invoice' }
  ],
  'share:get-templates': [],
  'share:set-templates': [
    {
      invoice: 'a {number}',
      estimate: 'b',
      sale_order: 'c',
      delivery_challan: 'd',
      payment_reminder: 'e'
    }
  ],
  'documents:preview-a4': [{ salesDocumentId: 1 }],
  'documents:print-a4': [{ salesDocumentId: 1 }],
  'sales:resume-held': [{ heldBillId: 1 }],
  'sales:discard-held': [{ heldBillId: 1 }],
  'printers:list': [],
  'printers:get-config': [],
  'printers:set-config': [
    {
      printerName: null,
      paperWidthMm: 80,
      printMode: 'driver',
      autoPrintReceipt: false,
      openCashDrawer: false
    }
  ],
  'printers:test-print': [],
  'printers:get-invoice-config': [],
  'printers:set-invoice-config': [
    {
      enabled: false,
      printerName: null,
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    }
  ],
  'printers:test-invoice-print': [],
  'printers:get-label-config': [],
  'printers:set-label-config': [
    {
      printerName: null,
      sizeId: 'roll-50x30',
      fields: {
        shopName: true,
        price: true,
        mrp: true,
        sku: false,
        packedDate: true,
        location: false
      }
    }
  ],
  'invoices:get-logo': [],
  'invoices:set-logo': [{ dataUrl: null }],
  'invoices:preview': [{ saleId: 1 }],
  'invoices:print': [{ saleId: 1 }],
  'receipts:preview': [{ saleId: 1 }],
  'receipts:print': [{ saleId: 1 }],
  'labels:preview': [{ items: [{ variantId: 1, copies: 1 }] }],
  'labels:print': [{ items: [{ variantId: 1, copies: 1 }] }],
  'grocery:get-weigh-barcode': [],
  'grocery:set-weigh-barcode': [{ enabled: true, weightPrefix: '20', pricePrefix: '21' }],
  'suppliers:list': [{}],
  'suppliers:create': [
    {
      name: 'Rogue Traders',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }
  ],
  'suppliers:update': [
    {
      supplierId: 1,
      name: 'Hijacked Traders',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }
  ],
  'suppliers:set-active': [{ supplierId: 1, active: false }],
  'suppliers:get-opening-balance': [{ supplierId: 1 }],
  'suppliers:set-opening-balance': [{ supplierId: 1, amountMinor: 50_000, asOfDate: '2026-10-01' }],
  'suppliers:reverse-opening-balance': [{ supplierId: 1, reason: 'Typed the wrong amount' }],
  'suppliers:record-payment': [
    {
      requestKey: 'access-test-1',
      supplierId: 1,
      amountMinor: 50_000,
      method: 'cash',
      paidOn: '2026-10-01',
      reference: null,
      note: null
    }
  ],
  'suppliers:list-payments': [{ supplierId: 1 }],
  'suppliers:get-payment': [{ supplierPaymentId: 1 }],
  'suppliers:list-bills': [{ supplierId: 1 }],
  'suppliers:set-payment-allocations': [{ supplierPaymentId: 1, allocations: [] }],
  'suppliers:reverse-payment': [{ supplierPaymentId: 1, reason: 'Entered twice' }],
  'suppliers:list-returnable': [{ supplierId: 1 }],
  'suppliers:record-return': [
    {
      requestKey: 'return-1',
      supplierId: 1,
      returnedOn: '2026-10-01',
      reason: 'Damaged in transit',
      note: null,
      supplierReference: null,
      items: [{ goodsReceiptItemId: 1, quantityMilli: 1000 }]
    }
  ],
  'suppliers:record-credit-note': [
    {
      requestKey: 'note-1',
      supplierId: 1,
      issuedOn: '2026-10-01',
      supplierReference: null,
      reason: 'Rate difference',
      lines: [{ description: 'Rate difference on bill', amountMinor: 5_000 }]
    }
  ],
  'suppliers:list-credit-notes': [{ supplierId: 1 }],
  'suppliers:get-credit-note': [{ supplierCreditNoteId: 1 }],
  'suppliers:set-credit-note-allocations': [{ supplierCreditNoteId: 1, allocations: [] }],
  'suppliers:reverse-credit-note': [{ supplierCreditNoteId: 1, reason: 'Entered twice' }],
  'suppliers:get-statement': [{ supplierId: 1 }],
  'suppliers:print-payment-voucher': [{ supplierPaymentId: 1 }],
  'suppliers:print-statement': [{ supplierId: 1 }],
  'suppliers:print-payment-voucher-a4': [{ supplierPaymentId: 1 }],
  'suppliers:print-statement-a4': [{ supplierId: 1 }],
  'purchases:list-orders': [{}],
  'purchases:get-order': [{ purchaseOrderId: 1 }],
  'purchases:save-order': [
    {
      supplierId: 1,
      notes: null,
      lines: [{ variantId: 1, quantityMilli: 1000, unitCostMinor: 100 }]
    }
  ],
  'purchases:confirm-order': [{ purchaseOrderId: 1 }],
  'purchases:cancel-order': [{ purchaseOrderId: 1 }],
  'purchases:close-order': [{ purchaseOrderId: 1 }],
  'purchases:delete-order': [{ purchaseOrderId: 1 }],
  'purchases:list-receipts': [{}],
  'purchases:get-receipt': [{ goodsReceiptId: 1 }],
  'purchases:save-receipt': [
    {
      supplierId: 1,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      lines: [{ variantId: 1, quantityMilli: 1000, unitCostMinor: 100 }],
      post: true
    }
  ],
  'purchases:post-receipt': [{ goodsReceiptId: 1 }],
  'purchases:delete-receipt': [{ goodsReceiptId: 1 }],
  'purchases:cost-history': [{ variantId: 1 }],
  'expenses:list-categories': [],
  'expenses:create-category': [{ name: 'Rogue category' }],
  'expenses:rename-category': [{ expenseCategoryId: 1, name: 'Renamed' }],
  'expenses:set-category-active': [{ expenseCategoryId: 1, active: false }],
  'expenses:list': [{}],
  'expenses:create': [
    {
      expenseCategoryId: 1,
      expenseDate: '2026-10-19',
      amountMinor: 100_00,
      paymentMethodId: 1,
      description: null
    }
  ],
  'expenses:update': [
    {
      expenseId: 1,
      expenseCategoryId: 1,
      expenseDate: '2026-10-19',
      amountMinor: 1,
      paymentMethodId: 1,
      description: null
    }
  ],
  'expenses:set-voided': [{ expenseId: 1, voided: true }],
  'customers:list': [{}],
  'customers:create': [
    { name: 'Rogue Customer', phone: null, email: null, address: null, taxRegistrationNumber: null }
  ],
  'customers:update': [
    {
      customerId: 1,
      name: 'Hijacked',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }
  ],
  'customers:set-active': [{ customerId: 1, active: false }],
  'customers:purchases': [{ customerId: 1 }],
  'customers:set-credit': [{ customerId: 1, allowCredit: true, creditLimitMinor: 500000 }],
  'customers:get-opening-balance': [{ customerId: 1 }],
  'customers:get-credit-status': [{ customerId: 1 }],
  'customers:get-statement': [{ customerId: 1 }],
  'serials:get-settings': [{ productId: 1 }],
  'serials:tracked-variants': [{ variantIds: [1] }],
  'serials:enable-tracking': [{ productId: 1, warrantyMonths: 0, lines: [] }],
  'serials:find-for-sale': [{ text: 'SN-1' }],
  'serials:lookup': [{ query: 'SN-1' }],
  'serials:customer-devices': [{ customerId: 1 }],
  'reports:devices-in-stock': [{}],
  'reports:warranty': [{ withinDays: 30 }],
  'reports:open-claims': [],
  'reports:devices-sold': [{ from: '2026-12-01', to: '2026-12-08' }],
  'serials:correct': [{ serialUnitId: 1, serialPrimary: 'SN-1', reason: 'Typing mistake' }],
  'serials:import-preview': [{ csv: 'sku,serial_primary' }],
  'serials:import-commit': [{ csv: 'sku,serial_primary' }],
  'warranty:open': [{ serialUnitId: 1, problem: 'Does not charge', requestKey: 'claim-1' }],
  'warranty:send': [{ claimId: 1, serviceCentre: 'Brand service centre' }],
  'warranty:repaired': [{ claimId: 1 }],
  'warranty:replace': [{ claimId: 1, serialPrimary: '356938035643809' }],
  'warranty:reject': [{ claimId: 1, note: 'Water damage' }],
  'warranty:hand-back': [{ claimId: 1 }],
  'warranty:cancel': [{ claimId: 1, note: 'Customer changed their mind' }],
  'warranty:get': [{ claimId: 1 }],
  'warranty:list': [{}],
  'warranty:print-slip': [{ claimId: 1 }],
  'warranty:print-slip-a4': [{ claimId: 1 }],
  'serials:set-tracking': [{ productId: 1, tracksSerials: true, warrantyMonths: 12 }],
  'import:customers-template': [],
  'import:customers-preview': [{ csvText: 'name\nMeena' }],
  'import:customers-commit': [{ csvText: 'name\nMeena' }],
  'reports:credit-reminders': [{ olderThanDays: 30 }],
  'customers:print-statement': [{ customerId: 1 }],
  'customers:print-statement-a4': [{ customerId: 1 }],
  'customers:print-repayment-receipt': [{ customerReceiptId: 1 }],
  'customers:print-repayment-receipt-a4': [{ customerReceiptId: 1 }],
  'customers:record-repayment': [
    {
      requestKey: 'rcp-1',
      customerId: 1,
      amountMinor: 50000,
      paymentMethodId: 1,
      receivedOn: '2026-10-19',
      reference: null,
      note: null
    }
  ],
  'customers:list-repayments': [{ customerId: 1 }],
  'customers:get-repayment': [{ customerReceiptId: 1 }],
  'customers:list-invoices': [{ customerId: 1 }],
  'customers:reverse-repayment': [{ customerReceiptId: 1, reason: 'Entered twice' }],
  'customers:set-repayment-allocations': [
    { customerReceiptId: 1, allocations: [{ saleId: 1, amountMinor: 100 }] }
  ],
  'customers:set-opening-balance': [{ customerId: 1, amountMinor: 50000, asOfDate: '2026-10-01' }],
  'customers:reverse-opening-balance': [{ customerId: 1, reason: 'Wrong amount' }],
  'credit:get-settings': [],
  'credit:set-settings': [{ defaultLimitMinor: 500000, overdueDays: 30 }],
  'returns:get-policy': [],
  'returns:set-policy': [{ windowDays: 7, managerCanOverride: true, noInvoiceLimitMinor: null }],
  'returns:find-sale': [{ invoiceNumber: 'INV000001' }],
  'returns:create': [
    {
      saleId: 1,
      reason: null,
      lines: [{ saleItemId: 1, quantityMilli: 1000, disposition: 'restock' }],
      refunds: [{ paymentMethodId: 1, amountMinor: 100 }]
    }
  ],
  'returns:list': [{}],
  'returns:get': [{ saleReturnId: 1 }],
  'returns:preview-receipt': [{ saleReturnId: 1 }],
  'returns:print-receipt': [{ saleReturnId: 1 }],
  'returns:preview-credit-note': [{ saleReturnId: 1 }],
  'returns:print-credit-note': [{ saleReturnId: 1 }],
  'returns:create-no-invoice': [
    {
      customerId: null,
      reason: 'Bought last month, no bill',
      lines: [{ variantId: 1, quantityMilli: 1000, disposition: 'restock', creditMinor: 100 }],
      refunds: [{ paymentMethodId: 1, amountMinor: 100 }]
    }
  ],
  'returns:get-no-invoice': [{ noInvoiceReturnId: 1 }],
  'returns:list-no-invoice': [{}],
  'returns:print-no-invoice-receipt': [{ noInvoiceReturnId: 1 }],
  'returns:list-reasons': [],
  'returns:create-reason': [{ name: 'Wrong colour' }],
  'returns:update-reason': [{ returnReasonCode: 'damaged', name: 'Damaged in transit' }],
  'returns:set-reason-active': [{ returnReasonCode: 'damaged', active: false }],
  'prices:resolve': [{ customerId: null, lines: [{ variantId: 1, quantityMilli: 1000 }] }],
  'price-lists:assign': [{ customerId: 1, priceListId: 2 }],
  'price-lists:list': [],
  'price-lists:create': [{ name: 'Wholesale' }],
  'price-lists:rename': [{ priceListId: 2, name: 'Trade' }],
  'price-lists:set-archived': [{ priceListId: 2, archived: true }],
  'price-lists:items': [{ priceListId: 1 }],
  'price-lists:add-item': [
    {
      priceListId: 1,
      variantId: 1,
      priceMinor: 100,
      minQuantityMilli: 0,
      validFrom: null,
      validTo: null
    }
  ],
  'price-lists:set-quantity-prices': [
    { priceListId: 1, variantId: 1, slabs: [{ minQuantityMilli: 10_000, priceMinor: 90 }] }
  ],
  'price-lists:schedule': [
    { priceListId: 1, variantId: 1, priceMinor: 100, minQuantityMilli: 0, from: '2030-01-01' }
  ],
  'price-lists:history': [{ variantId: 1 }],
  'offers:list': [{}],
  'offers:create': [
    {
      name: 'Diwali',
      kind: 'percent',
      value: 1000,
      productId: 1,
      categoryId: null,
      validFrom: '2030-01-01',
      validTo: '2030-01-10',
      canCombine: false
    }
  ],
  'offers:update': [
    {
      offerId: 1,
      name: 'Diwali',
      kind: 'percent',
      value: 1000,
      productId: 1,
      categoryId: null,
      validFrom: '2030-01-01',
      validTo: '2030-01-10',
      canCombine: false
    }
  ],
  'offers:set-archived': [{ offerId: 1, archived: true }],
  'price-lists:update-item': [
    { priceListItemId: 1, priceMinor: 100, minQuantityMilli: 0, validFrom: null, validTo: null }
  ],
  'price-lists:remove-item': [{ priceListItemId: 1 }],
  'price-lists:bulk-set': [{ priceListId: 1, percentBp: -500, categoryId: null, roundingMinor: 1 }],
  'price-lists:import-template': [],
  'price-lists:import-preview': [{ priceListId: 1, csvText: 'sku,price' }],
  'price-lists:import-commit': [{ priceListId: 1, csvText: 'sku,price' }],
  'exchanges:create': [
    {
      checkoutKey: 'exchange-1',
      saleId: 1,
      reason: null,
      returnLines: [{ saleItemId: 1, quantityMilli: 1000, disposition: 'restock' }],
      replacementLines: [{ variantId: 1, quantityMilli: 1000, unitPriceMinor: 100 }],
      settlement: []
    }
  ],
  'exchanges:find': [{ saleId: 1 }],
  'reports:sales': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:sales-by-hour': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:gst-summary': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:gst-export': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:top-products': [{ from: '2026-10-01', to: '2026-10-31', rankBy: 'value' }],
  'reports:stock': [{}],
  'reports:stock-movements': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:purchases': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:expenses': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:returns': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:sales-by': [{ by: 'cashier', from: '2026-10-01', to: '2026-10-31' }],
  'reports:collections': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:discounts': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:stock-detail': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:party-items': [{ side: 'sales', from: '2026-10-01', to: '2026-10-31' }],
  'reports:profit': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:day-book': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:profit-and-loss': [{ from: '2026-10-01', to: '2026-10-31' }],
  'reports:sale-profit': [{ saleId: 1 }],
  'sales:last-prices': [{ customerId: 1, variantId: 1 }],
  'sales:list-series': [],
  'sales:save-series': [{ prefix: 'EXP', resetsYearly: false, active: true }],
  'sales:set-standard-yearly': [{ resetsYearly: true }],
  'reports:receivables': [],
  'reports:payables': [],
  'reports:export': [{ report: 'sales', from: '2026-10-01', to: '2026-10-31' }],
  'reports:export-as': [
    { request: { report: 'sales', from: '2026-10-01', to: '2026-10-31' }, format: 'xlsx' }
  ],
  'backup:get-status': [],
  'backup:set-config': [
    {
      autoBackupEnabled: true,
      scheduleIntervalHours: 24,
      retentionCount: 30,
      destinationDir: null
    }
  ],
  'backup:pick-folder': [],
  'backup:pick-file': [],
  'backup:create': [{}],
  'backup:validate': [{ filePath: 'D:\\backups\\storepro.db' }],
  'backup:restore': [{ filePath: 'D:\\backups\\storepro.db' }],
  'import:products-template': [],
  'import:products-preview': [{ csvText: 'product_name,unit_code,selling_price\nRice,pcs,100' }],
  'import:products-commit': [{ csvText: 'product_name,unit_code,selling_price\nRice,pcs,100' }]
}

describe('access control over IPC', () => {
  const getDb = useMigratedDb()

  async function storeWith(...roles: RoleCode[]) {
    const bed = createTestbed(getDb())
    const ipc = createRealIpc(bed)
    await ipc.invoke('setup:complete', { store: TEST_STORE, administrator: OWNER })
    for (const roleCode of roles) {
      await ipc.invoke('users:create', {
        username: roleCode.replace('_', '-'),
        displayName: roleCode,
        roleCode,
        password: PASSWORD
      })
    }
    await ipc.invoke('auth:sign-out')
    return { ...bed, ...ipc }
  }

  const send = (ipc: { send: (c: string, i?: unknown) => Promise<unknown> }, channel: IpcChannel) =>
    ipc.send(channel, SAMPLE_INPUTS[channel][0])

  it('requires every channel to declare a valid access rule', async () => {
    const { handlers } = await storeWith()
    for (const channel of IPC_CHANNELS) {
      const { access } = handlers[channel]
      expect(
        ['public', 'password-change', 'signed-in'].includes(access) || isPermissionCode(access),
        `${channel} declares ${access}`
      ).toBe(true)
    }
  })

  it('keeps the list of public channels short and deliberate', async () => {
    const { handlers } = await storeWith()
    expect(IPC_CHANNELS.filter((channel) => handlers[channel].access === 'public')).toEqual([
      'app:get-info',
      'app:get-startup-status',
      'licence:get-status',
      'licence:activate',
      'licence:apply-code',
      'licence:refresh',
      'log:write',
      'auth:get-state',
      'auth:sign-in',
      'auth:sign-out',
      'auth:lock',
      'auth:unlock',
      'auth:reset-with-recovery-key',
      'auth:get-help-request',
      'auth:reset-with-help-code',
      'setup:get-options',
      'setup:complete',
      'sample:load'
    ])
  })

  it('refuses every guarded channel when nobody is signed in', async () => {
    const ipc = await storeWith()
    for (const channel of IPC_CHANNELS) {
      if (ipc.handlers[channel].access === 'public') continue
      expect(await send(ipc, channel), channel).toMatchObject({
        ok: false,
        error: { code: 'UNAUTHENTICATED' }
      })
    }
  })

  it.each(['cashier', 'inventory_operator'] as const)(
    'refuses a %s every channel their role does not allow, and changes nothing',
    async (roleCode) => {
      const ipc = await storeWith(roleCode)
      await ipc.invoke('auth:sign-in', { username: roleCode.replace('_', '-'), password: PASSWORD })
      const allowed = new Set(ipc.roles.permissionsOf(roleCode))
      const refused: string[] = []
      for (const channel of IPC_CHANNELS) {
        const { access } = ipc.handlers[channel]
        if (!isPermissionCode(access) || allowed.has(access)) continue
        const result = await send(ipc, channel)
        expect(result, channel).toMatchObject({
          ok: false,
          error: { code: 'FORBIDDEN', details: { permission: access } }
        })
        refused.push(channel)
      }
      expect(refused).toContain('users:create')
      // Nothing was written: no new user, and the owner's account is untouched.
      expect(
        ipc.users
          .list()
          .map((u) => u.username)
          .sort()
      ).toEqual([roleCode.replace('_', '-'), 'owner'].sort())
      expect(ipc.users.findByUsername('owner')).toMatchObject({
        displayName: OWNER.displayName,
        active: true,
        mustChangePassword: false
      })
      expect(ipc.audit().filter((entry) => entry.action === 'access.denied').length).toBe(
        refused.length
      )
    }
  )

  it("refuses a manager anything that would reach an administrator's access", async () => {
    const ipc = await storeWith('manager')
    await ipc.invoke('auth:sign-in', { username: 'manager', password: PASSWORD })
    for (const channel of [
      'users:create',
      'users:update',
      'users:set-active',
      'users:reset-password'
    ] as const) {
      expect(await send(ipc, channel), channel).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' }
      })
    }
    // Managers can still manage the roles they hold themselves.
    await expect(
      ipc.invoke('users:create', {
        username: 'meena',
        displayName: 'Meena',
        roleCode: 'cashier',
        password: PASSWORD
      })
    ).resolves.toMatchObject({ roleCode: 'cashier' })
  })
})
