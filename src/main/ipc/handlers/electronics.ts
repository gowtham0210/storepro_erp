import { z } from 'zod'
import {
  correctSerialSchema,
  enableSerialTrackingSchema,
  findForSaleSchema,
  customerDevicesSchema,
  serialLookupSchema,
  serialImportSchema,
  sendWarrantyClaimSchema,
  serialSettingsQuerySchema,
  setSerialTrackingSchema,
  trackedVariantsSchema,
  openWarrantyClaimSchema,
  warrantyClaimFilterSchema,
  warrantyClaimQuerySchema,
  warrantyClaimStepSchema,
  replaceWarrantyClaimSchema,
  warrantyClaimSlipSchema
} from '@shared/schemas/electronics'
import {
  devicesInStockSchema,
  devicesSoldSchema,
  warrantyReportSchema
} from '@shared/schemas/reports'
import type { DeviceReportService } from '../../electronics/serialReportService'
import type { SerialService } from '../../electronics/serialService'
import type { SerialStockService } from '../../electronics/serialStockService'
import type { WarrantyClaimService } from '../../electronics/warrantyClaimService'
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
  | 'reports:devices-in-stock'
  | 'reports:warranty'
  | 'reports:open-claims'
  | 'reports:devices-sold'
  | 'serials:import-preview'
  | 'serials:import-commit'
  | 'warranty:open'
  | 'warranty:send'
  | 'warranty:repaired'
  | 'warranty:replace'
  | 'warranty:reject'
  | 'warranty:hand-back'
  | 'warranty:cancel'
  | 'warranty:get'
  | 'warranty:list'
  | 'warranty:print-slip'
  | 'warranty:print-slip-a4'

/** The Electronics module's requests. All are refused while the module is switched off. */
export function createElectronicsHandlers(
  serials: SerialService,
  serialStock: SerialStockService,
  deviceReports: DeviceReportService,
  warrantyClaims: WarrantyClaimService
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
    // M19-16 to M19-18: the device reports, in the Reports screen when the module is on.
    'reports:devices-in-stock': {
      access: 'report.view',
      module: 'electronics',
      input: devicesInStockSchema,
      handle: (input, { actor }) => deviceReports.inStock(actor, input)
    },
    'reports:warranty': {
      access: 'report.view',
      module: 'electronics',
      input: warrantyReportSchema,
      handle: (input, { actor }) => deviceReports.warranty(actor, input)
    },
    // M19-20: the warranty claims not yet finished, on the warranty report.
    'reports:open-claims': {
      access: 'report.view',
      module: 'electronics',
      input: z.void(),
      handle: (_input, { actor }) => deviceReports.openClaims(actor)
    },
    'reports:devices-sold': {
      access: 'report.view',
      module: 'electronics',
      input: devicesSoldSchema,
      handle: (input, { actor }) => deviceReports.sold(actor, input)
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
    },
    // M25-19: anyone who can sell opens a claim; a claim out of warranty also needs
    // warranty.manage, which the service checks, so a cashier can bring a manager's approval.
    'warranty:open': {
      access: 'sale.create',
      overridable: true,
      module: 'electronics',
      input: openWarrantyClaimSchema,
      handle: (input, { actor }) => warrantyClaims.open(actor, input)
    },
    'warranty:send': {
      access: 'warranty.manage',
      overridable: true,
      module: 'electronics',
      input: sendWarrantyClaimSchema,
      handle: (input, { actor }) => warrantyClaims.send(actor, input)
    },
    'warranty:repaired': {
      access: 'warranty.manage',
      overridable: true,
      module: 'electronics',
      input: warrantyClaimStepSchema,
      handle: (input, { actor }) => warrantyClaims.repaired(actor, input)
    },
    'warranty:replace': {
      access: 'warranty.manage',
      overridable: true,
      module: 'electronics',
      input: replaceWarrantyClaimSchema,
      handle: (input, { actor }) => warrantyClaims.replace(actor, input)
    },
    'warranty:reject': {
      access: 'warranty.manage',
      overridable: true,
      module: 'electronics',
      input: warrantyClaimStepSchema,
      handle: (input, { actor }) => warrantyClaims.reject(actor, input)
    },
    'warranty:hand-back': {
      access: 'warranty.manage',
      overridable: true,
      module: 'electronics',
      input: warrantyClaimStepSchema,
      handle: (input, { actor }) => warrantyClaims.handBack(actor, input)
    },
    'warranty:cancel': {
      access: 'warranty.manage',
      overridable: true,
      module: 'electronics',
      input: warrantyClaimStepSchema,
      handle: (input, { actor }) => warrantyClaims.cancel(actor, input)
    },
    'warranty:get': {
      access: 'inventory.view',
      module: 'electronics',
      input: warrantyClaimQuerySchema,
      handle: ({ claimId }, { actor }) => warrantyClaims.get(actor, claimId)
    },
    'warranty:list': {
      access: 'inventory.view',
      module: 'electronics',
      input: warrantyClaimFilterSchema,
      handle: (input, { actor }) => warrantyClaims.list(actor, input)
    },
    // M25-21: the slip the customer takes home.
    'warranty:print-slip': {
      access: 'inventory.view',
      module: 'electronics',
      input: warrantyClaimSlipSchema.pick({ claimId: true }),
      handle: (input, { actor }) => warrantyClaims.printSlip(actor, input)
    },
    'warranty:print-slip-a4': {
      access: 'inventory.view',
      module: 'electronics',
      input: warrantyClaimSlipSchema,
      handle: (input, { actor }) => warrantyClaims.printSlipA4(actor, input)
    }
  }
}
