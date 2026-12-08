import {
  correctSerialSchema,
  enableSerialTrackingSchema,
  findForSaleSchema,
  customerDevicesSchema,
  serialLookupSchema,
  serialImportSchema,
  serialSettingsQuerySchema,
  setSerialTrackingSchema,
  trackedVariantsSchema
} from '@shared/schemas/electronics'
import type { SerialService } from '../../electronics/serialService'
import type { SerialStockService } from '../../electronics/serialStockService'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'serials:get-settings'
  | 'serials:set-tracking'
  | 'serials:tracked-variants'
  | 'serials:enable-tracking'
  | 'serials:find-for-sale'
  | 'serials:correct'
  | 'serials:lookup'
  | 'serials:customer-devices'
  | 'serials:import-preview'
  | 'serials:import-commit'

/** The Electronics module's requests. All are refused while the module is switched off. */
export function createElectronicsHandlers(
  serials: SerialService,
  serialStock: SerialStockService
): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    'serials:get-settings': {
      access: 'product.view',
      module: 'electronics',
      input: serialSettingsQuerySchema,
      handle: ({ productId }, { actor }) => serials.getSettings(actor, productId)
    },
    'serials:tracked-variants': {
      access: 'product.view',
      input: trackedVariantsSchema,
      handle: ({ variantIds }, { actor }) => serials.trackedVariants(actor, variantIds)
    },
    'serials:set-tracking': {
      access: 'product.manage',
      module: 'electronics',
      input: setSerialTrackingSchema,
      handle: (input, { actor }) => serials.setTracking(actor, input)
    },
    // The service also needs `stock.adjust`: the flow counts the stock out and back in.
    'serials:enable-tracking': {
      access: 'product.manage',
      module: 'electronics',
      input: enableSerialTrackingSchema,
      handle: (input, { actor }) => serialStock.enableTracking(actor, input)
    },
    'serials:find-for-sale': {
      access: 'sale.create',
      module: 'electronics',
      input: findForSaleSchema,
      handle: ({ text }, { actor }) => serials.findForSale(actor, text)
    },
    // M25-16: shown on the customer's account page, so it needs only customer.view.
    'serials:customer-devices': {
      access: 'customer.view',
      module: 'electronics',
      input: customerDevicesSchema,
      handle: ({ customerId }, { actor }) => serials.customerDevices(actor, customerId)
    },
    'serials:lookup': {
      access: 'inventory.view',
      module: 'electronics',
      input: serialLookupSchema,
      handle: ({ query }, { actor }) => serials.lookup(actor, query)
    },
    // A cashier can ask a manager to approve it; the approver is saved on the history entry.
    'serials:correct': {
      access: 'serial.edit',
      overridable: true,
      module: 'electronics',
      input: correctSerialSchema,
      handle: (input, { actor }) => serials.correctSerial(actor, input)
    },
    'serials:import-preview': {
      access: 'data.import',
      module: 'electronics',
      input: serialImportSchema,
      handle: (input, { actor }) => serialStock.previewImport(actor, input)
    },
    'serials:import-commit': {
      access: 'data.import',
      module: 'electronics',
      input: serialImportSchema,
      handle: (input, { actor }) => serialStock.commitImport(actor, input)
    }
  }
}
