import type { Migration } from '../migrator'
import initialSchema from './0001_initial_schema.sql?raw'
import authentication from './0002_authentication.sql?raw'
import permissions from './0003_permissions.sql?raw'
import auditLog from './0004_audit_log.sql?raw'
import catalogue from './0005_catalogue.sql?raw'
import pricing from './0006_pricing.sql?raw'
import backup from './0007_backup.sql?raw'
import release11Permissions from './0008_release_1_1_permissions.sql?raw'
import supplierDues from './0009_supplier_dues.sql?raw'
import customerCredit from './0010_customer_credit.sql?raw'
import returnPolicy from './0011_return_policy.sql?raw'
import noInvoiceReturns from './0012_no_invoice_returns.sql?raw'
import exchanges from './0013_exchanges.sql?raw'
import returnReasons from './0014_return_reasons.sql?raw'
import priceLists from './0015_price_lists.sql?raw'
import salePrices from './0016_sale_prices.sql?raw'
import offers from './0017_offers.sql?raw'
import minimumMargin from './0018_minimum_margin.sql?raw'
import heldPrices from './0019_held_prices.sql?raw'
import purchaseReturns from './0020_purchase_returns.sql?raw'
import electronicsPermissions from './0021_electronics_permissions.sql?raw'
import electronicsSerials from './0022_electronics_serials.sql?raw'
import saleCustomerDetails from './0023_sale_customer_details.sql?raw'
import recoveryKeys from './0024_recovery_keys.sql?raw'
import purchaseGst from './0026_purchase_gst.sql?raw'
import supplierReturnDevices from './0027_supplier_return_devices.sql?raw'
import placeOfSupply from './0028_place_of_supply.sql?raw'
import salesDocuments from './0029_sales_documents.sql?raw'
import documentConversion from './0030_document_conversion.sql?raw'
import orderAdvances from './0031_order_advances.sql?raw'
import saleReferences from './0032_sale_references.sql?raw'
import saleItemNote from './0033_sale_item_note.sql?raw'
import paymentTerms from './0034_payment_terms.sql?raw'
import invoiceSeries from './0035_invoice_series.sql?raw'
import itemLocation from './0036_item_location.sql?raw'
import customFields from './0037_custom_fields.sql?raw'
import packLinks from './0038_pack_links.sql?raw'
import supplierBillGst from './0039_supplier_bill_gst.sql?raw'
import warrantyClaimsAndSupplierDevices from './0025_warranty_claims_and_supplier_devices.sql?raw'

/**
 * Every schema change, in order. Rules:
 *  - Never edit or remove a migration that has shipped: its checksum is
 *    recorded in each database, and a mismatch stops the app from starting.
 *  - Add a new file with the next version number instead.
 *  - Set `foreignKeysOff` for migrations that rebuild tables (SQLite's
 *    12-step ALTER procedure); foreign keys are re-checked before commit.
 */
export const migrations: readonly Migration[] = [
  { version: 1, name: 'initial_schema', sql: initialSchema },
  { version: 2, name: 'authentication', sql: authentication },
  { version: 3, name: 'permissions', sql: permissions },
  { version: 4, name: 'audit_log', sql: auditLog },
  { version: 5, name: 'catalogue', sql: catalogue },
  { version: 6, name: 'pricing', sql: pricing },
  { version: 7, name: 'backup', sql: backup },
  { version: 8, name: 'release_1_1_permissions', sql: release11Permissions },
  { version: 9, name: 'supplier_dues', sql: supplierDues },
  // Rebuilds payment_methods, which sales, returns and expenses refer to.
  { version: 10, name: 'customer_credit', sql: customerCredit, foreignKeysOff: true },
  { version: 11, name: 'return_policy', sql: returnPolicy },
  { version: 12, name: 'no_invoice_returns', sql: noInvoiceReturns },
  { version: 13, name: 'exchanges', sql: exchanges },
  { version: 14, name: 'return_reasons', sql: returnReasons },
  { version: 15, name: 'price_lists', sql: priceLists },
  { version: 16, name: 'sale_prices', sql: salePrices },
  { version: 17, name: 'offers', sql: offers },
  { version: 18, name: 'minimum_margin', sql: minimumMargin },
  { version: 19, name: 'held_prices', sql: heldPrices },
  { version: 20, name: 'purchase_returns', sql: purchaseReturns },
  { version: 21, name: 'electronics_permissions', sql: electronicsPermissions },
  { version: 22, name: 'electronics_serials', sql: electronicsSerials },
  { version: 23, name: 'sale_customer_details', sql: saleCustomerDetails },
  { version: 24, name: 'recovery_keys', sql: recoveryKeys },
  // Rebuilds serial_events and document_sequences (Release 1.2.2, M25-18).
  {
    version: 25,
    name: 'warranty_claims_and_supplier_devices',
    sql: warrantyClaimsAndSupplierDevices,
    foreignKeysOff: true
  },
  { version: 26, name: 'purchase_gst', sql: purchaseGst },
  // The stock side of devices on a purchase return (Release 1.2.2, M15-20).
  { version: 27, name: 'supplier_return_devices', sql: supplierReturnDevices },
  // Where a sale was supplied, for IGST (GST phase C, step 2).
  { version: 28, name: 'place_of_supply', sql: placeOfSupply },
  // Quotations, sale orders and delivery challans (Phase C, M31-01).
  { version: 29, name: 'sales_documents', sql: salesDocuments },
  // Challans take stock out; documents are put on invoices a part at a time (M31-04, M31-05).
  { version: 30, name: 'document_conversion', sql: documentConversion },
  // Advance payments on sale orders (M31-03).
  { version: 31, name: 'order_advances', sql: orderAdvances },
  // The buyer's order number and date, and custom details on a bill (Phase E, M11-18, M11-19).
  { version: 32, name: 'sale_references', sql: saleReferences },
  // A note on one line of a bill (Phase E, M11-15).
  { version: 33, name: 'sale_item_note', sql: saleItemNote },
  // Payment terms per customer, kept on each credit sale (Phase E, M11-17).
  { version: 34, name: 'payment_terms', sql: paymentTerms },
  // More than one invoice number series (Phase E, M13-07).
  { version: 35, name: 'invoice_series', sql: invoiceSeries },
  // Shelf or rack location on each pack size.
  { version: 36, name: 'item_location', sql: itemLocation },
  // Custom product fields and values, included in item search.
  { version: 37, name: 'custom_fields', sql: customFields },
  // Linked pack sizes sharing stock with a smaller pack size of the same product.
  { version: 38, name: 'pack_links', sql: packLinks },
  // Supplier bills with GST, round-off, and frozen supplier and item details (Part B, B1).
  { version: 39, name: 'supplier_bill_gst', sql: supplierBillGst }
]
