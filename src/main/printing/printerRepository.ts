import type {
  InvoicePrinterConfig,
  LabelPrinterConfig,
  PrinterConfig,
  WeighBarcodeSettings
} from '@shared/ipc/contract'
import { EMPTY_A4_EXTRAS, type A4Extras } from '@shared/a4Extras'
import { isStoreLogoDataUrl } from '@shared/a4Page'
import { DEFAULT_LABEL_FIELDS } from '@shared/labelSheet'
import { DEFAULT_WEIGH_BARCODE_CONFIG } from '@shared/scanner'
import {
  a4ExtrasSchema,
  invoicePrinterConfigSchema,
  labelPrinterConfigSchema,
  printerConfigSchema,
  weighBarcodeSettingsSchema
} from '@shared/schemas/printing'
import { Repository } from '../db/repository'

const PRINTER_CONFIG_KEY = 'printerconfig'
const INVOICE_PRINTER_KEY = 'invoiceprinterconfig'
const LABEL_PRINTER_KEY = 'labelprinterconfig'
const STORE_LOGO_KEY = 'storelogo'
const WEIGH_BARCODE_KEY = 'weighbarcodeconfig'
const A4_EXTRAS_KEY = 'a4extras'

export const DEFAULT_PRINTER_CONFIG: PrinterConfig = {
  printerName: null,
  paperWidthMm: 80,
  printMode: 'driver',
  autoPrintReceipt: false,
  openCashDrawer: false
}

/** A4-02: the A4 invoice printer is off until an administrator chooses a printer and switches it on. */
export const DEFAULT_INVOICE_PRINTER_CONFIG: InvoicePrinterConfig = {
  enabled: false,
  printerName: null,
  paperSize: 'A4',
  onlyPrinter: false,
  autoPrintAfterCheckout: 'none'
}

export const DEFAULT_LABEL_PRINTER_CONFIG: LabelPrinterConfig = {
  printerName: null,
  sizeId: 'roll-50x30',
  fields: { ...DEFAULT_LABEL_FIELDS }
}

/**
 * Device-local printer configuration and grocery variable-weight barcode
 * settings stored in `app_settings` (M21-02, M21-03, M24-02).
 */
export class PrinterRepository extends Repository {
  getPrinterConfig(): PrinterConfig {
    const row = this.db.get<{ setting_value: string }>(
      'SELECT setting_value FROM app_settings WHERE setting_key = ?',
      [PRINTER_CONFIG_KEY]
    )
    if (!row) return { ...DEFAULT_PRINTER_CONFIG }
    try {
      const parsed = printerConfigSchema.safeParse(JSON.parse(row.setting_value))
      return parsed.success ? parsed.data : { ...DEFAULT_PRINTER_CONFIG }
    } catch {
      return { ...DEFAULT_PRINTER_CONFIG }
    }
  }

  setPrinterConfig(config: PrinterConfig): PrinterConfig {
    const clean = printerConfigSchema.parse(config)
    const now = this.now()
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (setting_key) DO UPDATE SET
         setting_value = excluded.setting_value,
         updated_at = excluded.updated_at`,
      [PRINTER_CONFIG_KEY, JSON.stringify(clean), now]
    )
    return clean
  }

  getInvoicePrinterConfig(): InvoicePrinterConfig {
    const row = this.db.get<{ setting_value: string }>(
      'SELECT setting_value FROM app_settings WHERE setting_key = ?',
      [INVOICE_PRINTER_KEY]
    )
    if (!row) return { ...DEFAULT_INVOICE_PRINTER_CONFIG }
    try {
      const parsed = invoicePrinterConfigSchema.safeParse(JSON.parse(row.setting_value))
      return parsed.success ? parsed.data : { ...DEFAULT_INVOICE_PRINTER_CONFIG }
    } catch {
      return { ...DEFAULT_INVOICE_PRINTER_CONFIG }
    }
  }

  setInvoicePrinterConfig(config: InvoicePrinterConfig): InvoicePrinterConfig {
    const clean = invoicePrinterConfigSchema.parse(config)
    const now = this.now()
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (setting_key) DO UPDATE SET
         setting_value = excluded.setting_value,
         updated_at = excluded.updated_at`,
      [INVOICE_PRINTER_KEY, JSON.stringify(clean), now]
    )
    return clean
  }

  getLabelPrinterConfig(): LabelPrinterConfig {
    const row = this.db.get<{ setting_value: string }>(
      'SELECT setting_value FROM app_settings WHERE setting_key = ?',
      [LABEL_PRINTER_KEY]
    )
    if (!row) return structuredClone(DEFAULT_LABEL_PRINTER_CONFIG)
    try {
      const parsed = labelPrinterConfigSchema.safeParse(JSON.parse(row.setting_value))
      return parsed.success ? parsed.data : structuredClone(DEFAULT_LABEL_PRINTER_CONFIG)
    } catch {
      return structuredClone(DEFAULT_LABEL_PRINTER_CONFIG)
    }
  }

  setLabelPrinterConfig(config: LabelPrinterConfig): LabelPrinterConfig {
    const clean = labelPrinterConfigSchema.parse(config)
    const now = this.now()
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (setting_key) DO UPDATE SET
         setting_value = excluded.setting_value,
         updated_at = excluded.updated_at`,
      [LABEL_PRINTER_KEY, JSON.stringify(clean), now]
    )
    return clean
  }

  /** A4-20: the terms and signature for A4 documents; empty when none is saved or the value is damaged. */
  getA4Extras(): A4Extras {
    const row = this.db.get<{ setting_value: string }>(
      'SELECT setting_value FROM app_settings WHERE setting_key = ?',
      [A4_EXTRAS_KEY]
    )
    if (!row) return structuredClone(EMPTY_A4_EXTRAS)
    try {
      const parsed = a4ExtrasSchema.safeParse(JSON.parse(row.setting_value))
      return parsed.success ? parsed.data : structuredClone(EMPTY_A4_EXTRAS)
    } catch {
      return structuredClone(EMPTY_A4_EXTRAS)
    }
  }

  setA4Extras(extras: A4Extras): A4Extras {
    const clean = a4ExtrasSchema.parse(extras)
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (setting_key) DO UPDATE SET setting_value = excluded.setting_value,
         updated_at = excluded.updated_at`,
      [A4_EXTRAS_KEY, JSON.stringify(clean), this.now()]
    )
    return clean
  }

  /** A4-16: the logo for A4 documents; null when none is saved or the saved value is damaged. */
  getStoreLogo(): string | null {
    const row = this.db.get<{ setting_value: string }>(
      'SELECT setting_value FROM app_settings WHERE setting_key = ?',
      [STORE_LOGO_KEY]
    )
    return row && isStoreLogoDataUrl(row.setting_value) ? row.setting_value : null
  }

  /** Saves the logo, or removes it when `dataUrl` is null. A value that is not a PNG or JPEG is refused. */
  setStoreLogo(dataUrl: string | null): void {
    if (dataUrl === null) {
      this.db.run('DELETE FROM app_settings WHERE setting_key = ?', [STORE_LOGO_KEY])
      return
    }
    if (!isStoreLogoDataUrl(dataUrl)) {
      throw new Error('The logo must be a PNG or JPEG picture smaller than 150 KB')
    }
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (setting_key) DO UPDATE SET
         setting_value = excluded.setting_value,
         updated_at = excluded.updated_at`,
      [STORE_LOGO_KEY, dataUrl, this.now()]
    )
  }

  getWeighBarcodeSettings(): WeighBarcodeSettings {
    const row = this.db.get<{ setting_value: string }>(
      'SELECT setting_value FROM app_settings WHERE setting_key = ?',
      [WEIGH_BARCODE_KEY]
    )
    if (!row) return { ...DEFAULT_WEIGH_BARCODE_CONFIG }
    try {
      const parsed = weighBarcodeSettingsSchema.safeParse(JSON.parse(row.setting_value))
      return parsed.success ? parsed.data : { ...DEFAULT_WEIGH_BARCODE_CONFIG }
    } catch {
      return { ...DEFAULT_WEIGH_BARCODE_CONFIG }
    }
  }

  setWeighBarcodeSettings(settings: WeighBarcodeSettings): WeighBarcodeSettings {
    const clean = weighBarcodeSettingsSchema.parse(settings)
    const now = this.now()
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (setting_key) DO UPDATE SET
         setting_value = excluded.setting_value,
         updated_at = excluded.updated_at`,
      [WEIGH_BARCODE_KEY, JSON.stringify(clean), now]
    )
    return clean
  }
}
