import {
  priceListArchiveSchema,
  priceListBulkSchema,
  priceListImportSchema,
  priceListItemFilterSchema,
  priceListItemInputSchema,
  priceListItemRemoveSchema,
  priceListItemUpdateSchema,
  priceListNameSchema,
  priceListRenameSchema
} from '@shared/schemas/pricing'
import { z } from 'zod'
import type { PriceListImportService } from '../../pricing/priceListImportService'
import type { PriceListService } from '../../pricing/priceListService'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'price-lists:list'
  | 'price-lists:create'
  | 'price-lists:rename'
  | 'price-lists:set-archived'
  | 'price-lists:items'
  | 'price-lists:add-item'
  | 'price-lists:update-item'
  | 'price-lists:remove-item'
  | 'price-lists:bulk-set'
  | 'price-lists:import-template'
  | 'price-lists:import-preview'
  | 'price-lists:import-commit'

export function createPriceListHandlers(
  lists: PriceListService,
  imports: PriceListImportService
): { [C in Channel]: HandlerDefinition<C> } {
  return {
    'price-lists:list': {
      access: 'sale.view',
      input: z.void(),
      handle: (_input, { actor }) => lists.list(actor)
    },
    'price-lists:create': {
      access: 'price.manage',
      input: priceListNameSchema,
      handle: (input, { actor }) => lists.create(actor, input)
    },
    'price-lists:rename': {
      access: 'price.manage',
      input: priceListRenameSchema,
      handle: (input, { actor }) => lists.rename(actor, input)
    },
    'price-lists:set-archived': {
      access: 'price.manage',
      input: priceListArchiveSchema,
      handle: (input, { actor }) => lists.setArchived(actor, input)
    },
    'price-lists:items': {
      access: 'price.manage',
      input: priceListItemFilterSchema,
      handle: (input, { actor }) => lists.items(actor, input)
    },
    'price-lists:add-item': {
      access: 'price.manage',
      input: priceListItemInputSchema,
      handle: (input, { actor }) => lists.addItem(actor, input)
    },
    'price-lists:update-item': {
      access: 'price.manage',
      input: priceListItemUpdateSchema,
      handle: (input, { actor }) => lists.updateItem(actor, input)
    },
    'price-lists:remove-item': {
      access: 'price.manage',
      input: priceListItemRemoveSchema,
      handle: (input, { actor }) => lists.removeItem(actor, input)
    },
    'price-lists:bulk-set': {
      access: 'price.manage',
      input: priceListBulkSchema,
      handle: (input, { actor }) => lists.bulkSet(actor, input)
    },
    'price-lists:import-template': {
      access: 'price.manage',
      input: z.void(),
      handle: (_input, { actor }) => imports.getTemplate(actor)
    },
    'price-lists:import-preview': {
      access: 'price.manage',
      input: priceListImportSchema,
      handle: (input, { actor }) => imports.preview(actor, input)
    },
    'price-lists:import-commit': {
      access: 'price.manage',
      input: priceListImportSchema,
      handle: (input, { actor }) => imports.commit(actor, input)
    }
  }
}
