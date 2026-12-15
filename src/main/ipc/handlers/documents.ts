import { z } from 'zod'
import {
  salesDocumentCancelSchema,
  salesDocumentFilterSchema,
  orderAdvanceSchema,
  salesDocumentIdSchema,
  salesDocumentInputSchema,
  salesDocumentPrintSchema,
  salesDocumentUpdateSchema
} from '@shared/schemas/documents'
import type { SalesDocumentService } from '../../documents/salesDocumentService'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'documents:create'
  | 'documents:update'
  | 'documents:cancel'
  | 'documents:get'
  | 'documents:list'
  | 'documents:record-advance'
  | 'documents:of-sale'
  | 'reports:open-documents'
  | 'documents:preview-a4'
  | 'documents:print-a4'

/**
 * Quotations, sale orders and delivery challans (Phase C, M31). The permission depends on the kind of
 * document (`quote.manage`, `order.manage` or `challan.manage`), so the service checks it.
 */
export function createDocumentHandlers(documents: SalesDocumentService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    'documents:create': {
      access: 'signed-in',
      input: salesDocumentInputSchema,
      handle: (input, { actor }) => documents.create(actor, input)
    },
    'documents:update': {
      access: 'signed-in',
      input: salesDocumentUpdateSchema,
      handle: (input, { actor }) => documents.update(actor, input)
    },
    'documents:cancel': {
      access: 'signed-in',
      input: salesDocumentCancelSchema,
      handle: (input, { actor }) => documents.cancel(actor, input)
    },
    'documents:get': {
      access: 'signed-in',
      input: salesDocumentIdSchema,
      handle: ({ salesDocumentId }, { actor }) => documents.get(actor, salesDocumentId)
    },
    'reports:open-documents': {
      access: 'report.view',
      input: z.void(),
      handle: (_input, { actor }) => documents.openReport(actor)
    },
    'documents:of-sale': {
      access: 'sale.view',
      input: z.object({ saleId: z.number().int().positive() }),
      handle: ({ saleId }, { actor }) => documents.linksOfSale(actor, saleId)
    },
    'documents:record-advance': {
      access: 'signed-in',
      input: orderAdvanceSchema,
      handle: (input, { actor }) => documents.recordAdvance(actor, input)
    },
    'documents:preview-a4': {
      access: 'signed-in',
      input: salesDocumentIdSchema,
      handle: ({ salesDocumentId }, { actor }) => documents.previewA4(actor, salesDocumentId)
    },
    'documents:print-a4': {
      access: 'signed-in',
      input: salesDocumentPrintSchema,
      handle: (input, { actor }) => documents.printA4(actor, input)
    },
    'documents:list': {
      access: 'signed-in',
      input: salesDocumentFilterSchema,
      handle: (input, { actor }) => documents.list(actor, input)
    }
  }
}
