import {
  findReturnSaleSchema,
  noInvoiceReceiptPrintSchema,
  noInvoiceReturnIdSchema,
  noInvoiceReturnInputSchema,
  returnIdSchema,
  returnInputSchema,
  returnListFilterSchema,
  returnPolicySchema,
  creditNotePrintSchema,
  creditNoteSchema,
  returnReceiptPrintSchema,
  returnReceiptSchema
} from '@shared/schemas/returns'
import { z } from 'zod'
import type { ReturnService } from '../../returns/returnService'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'returns:create-no-invoice'
  | 'returns:get-no-invoice'
  | 'returns:list-no-invoice'
  | 'returns:print-no-invoice-receipt'
  | 'returns:get-policy'
  | 'returns:set-policy'
  | 'returns:find-sale'
  | 'returns:create'
  | 'returns:list'
  | 'returns:get'
  | 'returns:preview-receipt'
  | 'returns:print-receipt'
  | 'returns:preview-credit-note'
  | 'returns:print-credit-note'

export function createReturnHandlers(returns: ReturnService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    // M16-12: managers and administrators; a cashier asks a manager to approve.
    'returns:create-no-invoice': {
      access: 'return.noinvoice',
      overridable: true,
      input: noInvoiceReturnInputSchema,
      handle: (input, { actor }) => returns.createNoInvoice(actor, input)
    },
    'returns:get-no-invoice': {
      access: 'sale.view',
      input: noInvoiceReturnIdSchema,
      handle: (input, { actor }) => returns.getNoInvoice(actor, input)
    },
    'returns:list-no-invoice': {
      access: 'sale.view',
      input: returnListFilterSchema,
      handle: (input, { actor }) => returns.listNoInvoice(actor, input)
    },
    'returns:print-no-invoice-receipt': {
      access: 'sale.view',
      overridable: true,
      input: noInvoiceReceiptPrintSchema,
      handle: (input, { actor }) => returns.printNoInvoiceReceipt(actor, input)
    },
    'returns:get-policy': {
      access: 'sale.view',
      input: z.void(),
      handle: (_input, { actor }) => returns.getPolicy(actor)
    },
    'returns:set-policy': {
      access: 'settings.edit',
      input: returnPolicySchema,
      handle: (input, { actor }) => returns.setPolicy(actor, input)
    },
    'returns:find-sale': {
      access: 'sale.view',
      input: findReturnSaleSchema,
      handle: (input, { actor }) => returns.findSale(actor, input)
    },
    'returns:create': {
      access: 'return.create',
      overridable: true,
      input: returnInputSchema,
      handle: (input, { actor }) => returns.create(actor, input)
    },
    'returns:list': {
      access: 'sale.view',
      input: returnListFilterSchema,
      handle: (input, { actor }) => returns.list(actor, input)
    },
    'returns:get': {
      access: 'sale.view',
      input: returnIdSchema,
      handle: (input, { actor }) => returns.get(actor, input)
    },
    'returns:preview-receipt': {
      access: 'sale.view',
      input: returnReceiptSchema,
      handle: (input, { actor }) => returns.previewReceipt(actor, input)
    },
    'returns:print-receipt': {
      access: 'sale.view',
      overridable: true,
      input: returnReceiptPrintSchema,
      handle: (input, { actor }) => returns.printReceipt(actor, input)
    },
    'returns:preview-credit-note': {
      access: 'sale.view',
      module: 'electronics',
      input: creditNoteSchema,
      handle: (input, { actor }) => returns.previewCreditNoteA4(actor, input)
    },
    'returns:print-credit-note': {
      access: 'sale.view',
      module: 'electronics',
      overridable: true,
      input: creditNotePrintSchema,
      handle: (input, { actor }) => returns.printCreditNoteA4(actor, input)
    }
  }
}
