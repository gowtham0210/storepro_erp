/**
 * The ways goods can move that a device with a serial number cannot take part in without naming
 * the device. (Purchase returns name their devices since Release 1.2.2, M15-20: see
 * `SupplierReturnSerialHooks`.)
 */
export type TrackedGoodsAction = 'no_invoice_return'

/**
 * M25-10: stock must always equal the devices in stock (docs/electronics.md §6.2). A flow that
 * changes stock without naming devices would break that, so it asks this guard first. The
 * Electronics module refuses when any of the items tracks serial numbers. With the module off,
 * or for items that do not track serial numbers, it does nothing.
 */
export interface TrackedGoodsGuard {
  refuse(variantIds: readonly number[], action: TrackedGoodsAction): void
}
