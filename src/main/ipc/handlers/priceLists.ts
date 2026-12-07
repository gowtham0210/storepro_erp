import {
  priceListArchiveSchema,
  priceListAssignSchema,
  priceListBulkSchema,
  priceListImportSchema,
  priceListItemFilterSchema,
  priceListItemInputSchema,
  priceListItemRemoveSchema,
  priceListItemUpdateSchema,
  priceHistorySchema,
  priceListNameSchema,
  priceListRenameSchema,
  quantityPricesSchema,
  resolvePricesSchema,
  schedulePriceSchema
} from '@shared/schemas/pricing'
import { z } from 'zod'
import type { PriceListImportService } from '../../pricing/priceListImportService'
import type { PriceListService } from '../../pricing/priceListService'
import type { PriceResolver } from '../../pricing/priceResolver'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'prices:resolve'
  | 'price-lists:assign'
  | 'price-lists:list'
  | 'price-lists:create'
  | 'price-lists:rename'
  | 'price-lists:set-archived'
  | 'price-lists:items'
  | 'price-lists:add-item'
  | 'price-lists:set-quantity-prices'
  | 'price-lists:schedule'
  | 'price-lists:history'
  | 'price-lists:update-item'
  | 'price-lists:remove-item'
  | 'price-lists:bulk-set'
  | 'price-lists:import-template'
  | 'price-lists:import-preview'
  | 'price-lists:import-commit'

export function createPriceListHandlers(
  lists: PriceListService,
  imports: PriceListImportService,
  resolver: PriceResolver
): { [C in Channel]: HandlerDefinition<C> } {
  return {
    // The cashier's screen asks for each line's price as the bill is built.
    'prices:resolve': {
      access: 'sale.create',
      input: resolvePricesSchema,
      handle: (input) => resolver.forLines(input.customerId, input.lines)
    },
    'price-lists:assign': {
      access: 'price.manage',
      input: priceListAssignSchema,
      handle: (input, { actor }) => lists.assign(actor, input)
    },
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
    'price-lists:set-quantity-prices': {
      access: 'price.manage',
      input: quantityPricesSchema,
      handle: (input, { actor }) => lists.setQuantityPrices(actor, input)
    },
    'price-lists:schedule': {
      access: 'price.manage',
      input: schedulePriceSchema,
      handle: (input, { actor }) => lists.schedulePrice(actor, input)
    },
    'price-lists:history': {
      access: 'price.manage',
      input: priceHistorySchema,
      handle: (input, { actor }) => lists.history(actor, input)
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
