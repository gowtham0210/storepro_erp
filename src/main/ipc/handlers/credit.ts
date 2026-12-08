import { z } from 'zod'
import {
  creditSettingsSchema,
  customerCreditSchema,
  customerIdSchema,
  customerOpeningBalanceReversalSchema,
  customerOpeningBalanceSchema,
  customerInvoiceListFilterSchema,
  customerReceiptAllocationSchema,
  customerReceiptA4Schema,
  customerReceiptIdSchema,
  customerReceiptListFilterSchema,
  customerReceiptReversalSchema,
  customerReceiptSchema,
  customerStatementA4Schema,
  customerStatementSchema
} from '@shared/schemas/credit'
import type { CreditService } from '../../credit/creditService'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'customers:set-credit'
  | 'customers:get-credit-status'
  | 'customers:get-statement'
  | 'customers:print-statement'
  | 'customers:print-statement-a4'
  | 'customers:print-repayment-receipt'
  | 'customers:print-repayment-receipt-a4'
  | 'customers:record-repayment'
  | 'customers:list-repayments'
  | 'customers:get-repayment'
  | 'customers:list-invoices'
  | 'customers:set-repayment-allocations'
  | 'customers:reverse-repayment'
  | 'customers:get-opening-balance'
  | 'customers:set-opening-balance'
  | 'customers:reverse-opening-balance'
  | 'credit:get-settings'
  | 'credit:set-settings'

/** Customer credit (M17, Release 1.1). */
export function createCreditHandlers(credit: CreditService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    // A cashier manages customers but needs a manager to approve a credit change.
    'customers:set-credit': {
      access: 'credit.override',
      overridable: true,
      input: customerCreditSchema,
      handle: (input, { actor }) => credit.setCustomerCredit(actor, input)
    },
    'customers:get-credit-status': {
      access: 'customer.view',
      input: customerIdSchema,
      handle: (input, { actor }) => credit.getCreditStatus(actor, input)
    },
    'customers:get-statement': {
      access: 'customer.view',
      input: customerStatementSchema,
      handle: (input, { actor }) => credit.getStatement(actor, input)
    },
    'customers:print-statement': {
      access: 'customer.view',
      input: customerStatementSchema,
      handle: (input, { actor }) => credit.printStatement(actor, input)
    },
    'customers:print-statement-a4': {
      access: 'customer.view',
      module: 'electronics',
      input: customerStatementA4Schema,
      handle: (input, { actor }) => credit.printStatementA4(actor, input)
    },
    'customers:print-repayment-receipt': {
      access: 'customer.view',
      input: customerReceiptA4Schema,
      handle: (input, { actor }) => credit.printRepaymentReceipt(actor, input)
    },
    'customers:print-repayment-receipt-a4': {
      access: 'customer.view',
      module: 'electronics',
      input: customerReceiptIdSchema,
      handle: (input, { actor }) => credit.printRepaymentReceiptA4(actor, input)
    },
    'customers:record-repayment': {
      access: 'credit.collect',
      input: customerReceiptSchema,
      handle: (input, { actor }) => credit.recordRepayment(actor, input)
    },
    'customers:list-repayments': {
      access: 'customer.view',
      input: customerReceiptListFilterSchema,
      handle: (input, { actor }) => credit.listRepayments(actor, input)
    },
    'customers:get-repayment': {
      access: 'customer.view',
      input: customerReceiptIdSchema,
      handle: (input, { actor }) => credit.getRepayment(actor, input)
    },
    'customers:list-invoices': {
      access: 'customer.view',
      input: customerInvoiceListFilterSchema,
      handle: (input, { actor }) => credit.listInvoices(actor, input)
    },
    'customers:set-repayment-allocations': {
      access: 'credit.collect',
      input: customerReceiptAllocationSchema,
      handle: (input, { actor }) => credit.setRepaymentAllocations(actor, input)
    },
    // M17-11: a cashier asks a manager to approve reversing a repayment.
    'customers:reverse-repayment': {
      access: 'credit.override',
      overridable: true,
      input: customerReceiptReversalSchema,
      handle: (input, { actor }) => credit.reverseRepayment(actor, input)
    },
    // M17-06: go-live data, entered by a manager or administrator.
    'customers:get-opening-balance': {
      access: 'customer.view',
      input: customerIdSchema,
      handle: (input, { actor }) => credit.getOpeningBalance(actor, input)
    },
    'customers:set-opening-balance': {
      access: 'credit.override',
      input: customerOpeningBalanceSchema,
      handle: (input, { actor }) => credit.setOpeningBalance(actor, input)
    },
    'customers:reverse-opening-balance': {
      access: 'credit.override',
      input: customerOpeningBalanceReversalSchema,
      handle: (input, { actor }) => credit.reverseOpeningBalance(actor, input)
    },
    'credit:get-settings': {
      access: 'customer.view',
      input: z.void(),
      handle: (_input, { actor }) => credit.getSettings(actor)
    },
    'credit:set-settings': {
      access: 'settings.edit',
      input: creditSettingsSchema,
      handle: (input, { actor }) => credit.setSettings(actor, input)
    }
  }
}
