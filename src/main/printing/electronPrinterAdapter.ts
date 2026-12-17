import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { app, BrowserWindow, dialog } from 'electron'
import type { InvoicePaperSize, PrinterDeviceInfo } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import type { PrinterAdapter, PrintPageSize } from './printingService'

const FALLBACK_DEFAULT_PRINTER: PrinterDeviceInfo = {
  name: 'System Default Printer',
  displayName: 'System Default Printer',
  isDefault: true
}

async function queryOsPrinters(): Promise<PrinterDeviceInfo[]> {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win || win.isDestroyed()) return []
  try {
    const printers = await win.webContents.getPrintersAsync()
    return printers.map((p) => {
      const record = p as unknown as { name: string; displayName?: string; isDefault?: boolean }
      return {
        name: record.name,
        displayName: record.displayName || record.name,
        isDefault: Boolean(record.isDefault)
      }
    })
  } catch {
    return []
  }
}

/** Chromium refuses an address longer than 2 MB, which a page of a few hundred labels passes. */
const MAX_DATA_URL_LENGTH = 1_500_000

/** Shows a page in a hidden window, then runs `use`. A large page goes through a temporary file. */
async function withPage<T>(win: BrowserWindow, html: string, use: () => Promise<T>): Promise<T> {
  const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
  if (dataUrl.length <= MAX_DATA_URL_LENGTH) {
    await win.loadURL(dataUrl)
    return use()
  }
  const folder = await mkdtemp(join(tmpdir(), 'storepro-print-'))
  try {
    const file = join(folder, 'page.html')
    await writeFile(file, html, 'utf8')
    await win.loadFile(file)
    return await use()
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined)
  }
}

function windowDimensionsFor(pageSize?: PrintPageSize): { width: number; height: number } {
  if (pageSize === 'A4') return { width: 794, height: 1123 }
  if (pageSize === 'A5') return { width: 794, height: 559 }
  if (pageSize && typeof pageSize === 'object') {
    return {
      width: Math.max(100, Math.round((pageSize.widthMm * 96) / 25.4)),
      height: Math.max(100, Math.round((pageSize.heightMm * 96) / 25.4))
    }
  }
  return { width: 360, height: 600 }
}

async function silentPrintHtmlWindow(
  html: string,
  deviceName: string,
  pageSize?: PrintPageSize,
  margins?: 'none'
): Promise<void> {
  const { width, height } = windowDimensionsFor(pageSize)
  const printWin = new BrowserWindow({
    show: false,
    // An A4 page is 794 × 1123 CSS pixels, A5 sideways 794 × 559; a receipt roll is narrow.
    width,
    height,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  try {
    const printPageOptions =
      typeof pageSize === 'object'
        ? {
            pageSize: {
              width: Math.round(pageSize.widthMm * 1000),
              height: Math.round(pageSize.heightMm * 1000)
            },
            margins: { marginType: 'none' as const }
          }
        : pageSize
          ? {
              pageSize,
              landscape: pageSize === 'A5',
              ...(margins === 'none' ? { margins: { marginType: 'none' as const } } : {})
            }
          : margins === 'none'
            ? { margins: { marginType: 'none' as const } }
            : {}
    await withPage(
      printWin,
      html,
      () =>
        new Promise<void>((resolve, reject) => {
          printWin.webContents.print(
            {
              silent: true,
              printBackground: true,
              deviceName,
              ...printPageOptions
            },
            (success, failureReason) => {
              if (success) {
                resolve()
              } else {
                reject(
                  new AppError(
                    'INTERNAL',
                    `Printer failed: ${failureReason || 'unknown print error'}`
                  )
                )
              }
            }
          )
        })
    )
  } finally {
    if (!printWin.isDestroyed()) {
      printWin.destroy()
    }
  }
}

/**
 * A4-14: asks where to save, then draws the page in a hidden window and writes it as an A4 PDF.
 * The page's own `@page` rules (margins, page numbers) are kept.
 */
async function savePageAsPdf(
  html: string,
  suggestedName: string,
  paperSize: InvoicePaperSize
): Promise<string | null> {
  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const dialogOptions = {
    title: 'Save as PDF',
    defaultPath: join(app.getPath('documents'), suggestedName),
    filters: [{ name: 'PDF document', extensions: ['pdf'] }]
  }
  const picked =
    parent && !parent.isDestroyed()
      ? await dialog.showSaveDialog(parent, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions)
  if (picked.canceled || !picked.filePath) return null
  const filePath =
    extname(picked.filePath).toLowerCase() === '.pdf' ? picked.filePath : `${picked.filePath}.pdf`

  const pdfWin = new BrowserWindow({
    show: false,
    width: 794,
    height: paperSize === 'A5' ? 559 : 1123,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    const pdf = await withPage(pdfWin, html, () =>
      pdfWin.webContents.printToPDF({
        pageSize: paperSize,
        landscape: paperSize === 'A5',
        printBackground: true,
        preferCSSPageSize: true
      })
    )
    await writeFile(filePath, pdf)
    return filePath
  } catch (failure) {
    throw new AppError(
      'INTERNAL',
      `The PDF could not be saved: ${failure instanceof Error ? failure.message : 'unknown error'}`
    )
  } finally {
    if (!pdfWin.isDestroyed()) pdfWin.destroy()
  }
}

/**
 * Electron printer adapter backed by `webContents.getPrintersAsync()` and
 * silent `webContents.print()` (M21-02, M21-04).
 */
export function createElectronPrinterAdapter(): PrinterAdapter {
  return {
    async listPrinters(): Promise<PrinterDeviceInfo[]> {
      const osPrinters = await queryOsPrinters()
      if (osPrinters.length === 0) {
        return [FALLBACK_DEFAULT_PRINTER]
      }
      return osPrinters
    },

    async printHtml(html, { printerName, pageSize, margins }): Promise<void> {
      if (printerName === null || printerName === FALLBACK_DEFAULT_PRINTER.name) {
        return
      }
      const osPrinters = await queryOsPrinters()
      const matched = osPrinters.find((p) => p.name === printerName)
      if (!matched) {
        throw new AppError(
          'NOT_FOUND',
          `Printer “${printerName}” is not available on this computer`
        )
      }
      await silentPrintHtmlWindow(html, matched.name, pageSize, margins)
    },

    savePdf(html, { suggestedName, paperSize }): Promise<string | null> {
      return savePageAsPdf(html, suggestedName, paperSize ?? 'A4')
    },

    async printEscPos(_bytes, { printerName, fallbackHtml }): Promise<void> {
      if (printerName === null || printerName === FALLBACK_DEFAULT_PRINTER.name) {
        return
      }
      const osPrinters = await queryOsPrinters()
      const matched = osPrinters.find((p) => p.name === printerName)
      if (!matched) {
        throw new AppError(
          'NOT_FOUND',
          `Printer “${printerName}” is not available on this computer`
        )
      }
      await silentPrintHtmlWindow(fallbackHtml, matched.name)
    }
  }
}
