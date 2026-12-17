import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  GoodsReceiptDetail,
  GoodsReceiptListItem,
  LabelPreview,
  LabelPrinterConfig,
  ProductDetail,
  PurchaseLineDetail
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { DEFAULT_LABEL_FIELDS } from '@shared/labelSheet'
import { labelsForReceipt } from '../purchasing/receiptLabels'
import { fakeBackend, STORE, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

function makeLine(overrides: Partial<PurchaseLineDetail> = {}): PurchaseLineDetail {
  return {
    lineNumber: 1,
    variantId: 10,
    name: 'Neem Soap 100 g',
    sku: 'SOAP-100',
    unitCode: 'pcs',
    allowsFraction: false,
    quantityMilli: 12_000,
    unitCostMinor: 2500,
    totalMinor: 30_000,
    ...overrides
  }
}

const DEFAULT_CONFIG: LabelPrinterConfig = {
  printerName: null,
  sizeId: 'roll-50x30',
  fields: { ...DEFAULT_LABEL_FIELDS }
}

function makePreview(overrides: Partial<LabelPreview> = {}): LabelPreview {
  return {
    sizeId: 'roll-50x30',
    labelCount: 13,
    pageCount: 13,
    warnings: [],
    first: {
      storeText: STORE.name,
      title: 'Neem Soap 100 g',
      priceText: '₹45.00',
      unitText: null,
      mrpText: 'MRP ₹50.00',
      mrpStruck: true,
      metaText: null,
      codeText: 'SOAP-100',
      barcodeSvg: '<svg role="img" aria-label="Barcode SOAP-100"></svg>'
    },
    ...overrides
  }
}

function serveReceiptList(items: readonly GoodsReceiptListItem[]): void {
  fakeBackend.on('suppliers:list', () => ({ items: [], total: 0 }))
  fakeBackend.on('purchases:list-receipts', () => ({ items: [...items], total: items.length }))
}

function makeReceiptListItem(overrides: Partial<GoodsReceiptListItem> = {}): GoodsReceiptListItem {
  return {
    goodsReceiptId: 1,
    receiptNumber: 'GRN000001',
    status: 'posted',
    supplierId: 1,
    supplierName: 'Anand Wholesale',
    orderNumber: null,
    supplierInvoiceNumber: 'INV-88',
    occurredAt: Date.UTC(2026, 9, 20, 6, 0),
    lineCount: 2,
    totalMinor: 50_000,
    paymentStatus: 'unpaid',
    paymentDueDate: null,
    ...overrides
  }
}

function makeReceiptDetail(overrides: Partial<GoodsReceiptDetail> = {}): GoodsReceiptDetail {
  return {
    goodsReceiptId: 1,
    receiptNumber: 'GRN000001',
    status: 'posted',
    supplierId: 1,
    supplierName: 'Anand Wholesale',
    purchaseOrderId: null,
    orderNumber: null,
    supplierInvoiceNumber: 'INV-88',
    supplierInvoiceDate: '2026-10-20',
    createdByName: 'Ravi Kumar',
    createdAt: Date.UTC(2026, 9, 20, 6, 0),
    postedAt: Date.UTC(2026, 9, 20, 6, 5),
    postedByName: 'Ravi Kumar',
    paymentDueDate: null,
    goodsMinor: 50_000,
    gstMinor: 0,
    roundOffMinor: 0,
    totalMinor: 50_000,
    gstMissingLines: 0,
    gstNotIncluded: false,
    lines: [
      makeLine({
        lineNumber: 1,
        variantId: 10,
        name: 'Neem Soap 100 g',
        sku: 'SOAP-100',
        unitCode: 'pcs',
        allowsFraction: false,
        quantityMilli: 12_000
      }),
      makeLine({
        lineNumber: 2,
        variantId: 20,
        name: 'Toor Dal',
        sku: 'DAL-1K',
        unitCode: 'kg',
        allowsFraction: true,
        quantityMilli: 2_500
      })
    ],
    ...overrides
  }
}

function serveLabelDialogDefaults(previewOverride?: Partial<LabelPreview>): void {
  fakeBackend.on('printers:get-label-config', () => DEFAULT_CONFIG)
  fakeBackend.on('labels:preview', (input) => {
    const labelCount = input.items.reduce((sum, item) => sum + item.copies, 0)
    return makePreview({
      sizeId: input.sizeId ?? DEFAULT_CONFIG.sizeId,
      labelCount,
      pageCount: labelCount,
      ...previewOverride
    })
  })
}

async function openPostedReceiptLabelsDialog(
  user: ReturnType<typeof userEvent.setup>,
  receipt: GoodsReceiptDetail = makeReceiptDetail()
): Promise<HTMLElement> {
  serveReceiptList([
    makeReceiptListItem({
      goodsReceiptId: receipt.goodsReceiptId,
      receiptNumber: receipt.receiptNumber,
      status: receipt.status,
      lineCount: receipt.lines.length,
      totalMinor: receipt.totalMinor
    })
  ])
  fakeBackend.on('purchases:get-receipt', () => receipt)
  serveLabelDialogDefaults()

  renderApp('/purchases?tab=receipts')
  await user.click(await screen.findByText(receipt.receiptNumber))

  const receiptDialog = await screen.findByRole('dialog', {
    name: `Receipt ${receipt.receiptNumber}`
  })
  await user.click(within(receiptDialog).getByRole('button', { name: 'Print labels' }))
  return await screen.findByRole('dialog', { name: `Print labels · ${receipt.receiptNumber}` })
}

describe('labelsForReceipt', () => {
  it('builds one item per pack size, sums repeated lines, caps at 500, and formats detail', () => {
    const items = labelsForReceipt([
      makeLine({
        lineNumber: 1,
        variantId: 1,
        name: 'Soap 100 g',
        sku: 'SOAP-100',
        unitCode: 'pcs',
        allowsFraction: false,
        quantityMilli: 12_000
      }),
      makeLine({
        lineNumber: 2,
        variantId: 2,
        name: 'Toor Dal',
        sku: 'DAL-LOOSE',
        unitCode: 'kg',
        allowsFraction: true,
        quantityMilli: 2_500
      }),
      makeLine({
        lineNumber: 3,
        variantId: 1,
        name: 'Soap 100 g',
        sku: 'SOAP-100',
        unitCode: 'pcs',
        allowsFraction: false,
        quantityMilli: 3_000
      }),
      makeLine({
        lineNumber: 4,
        variantId: 3,
        name: 'Matchbox',
        sku: 'MATCH-01',
        unitCode: 'pcs',
        allowsFraction: false,
        quantityMilli: 700_000
      })
    ])

    expect(items).toEqual([
      {
        variantId: 1,
        name: 'Soap 100 g',
        detail: 'SOAP-100 · 15 pcs received',
        copies: 15
      },
      {
        variantId: 2,
        name: 'Toor Dal',
        detail: 'DAL-LOOSE · 2.5 kg received',
        copies: 1
      },
      {
        variantId: 3,
        name: 'Matchbox',
        detail: 'MATCH-01 · 700 pcs received',
        copies: 500
      }
    ])
  })

  it('uses 12 copies for a single 12 pcs line', () => {
    const items = labelsForReceipt([
      makeLine({
        variantId: 9,
        name: 'Biscuit Pack',
        sku: 'BISC-01',
        unitCode: 'pcs',
        allowsFraction: false,
        quantityMilli: 12_000
      })
    ])
    expect(items).toEqual([
      {
        variantId: 9,
        name: 'Biscuit Pack',
        detail: 'BISC-01 · 12 pcs received',
        copies: 12
      }
    ])
  })
})

describe('Receipt Print labels flow and PrintLabelsDialog', () => {
  it('shows Print labels on a posted receipt and hides it on a draft receipt', async () => {
    const user = userEvent.setup()
    const posted = makeReceiptDetail({
      goodsReceiptId: 1,
      receiptNumber: 'GRN000001',
      status: 'posted'
    })
    const draft = makeReceiptDetail({
      goodsReceiptId: 2,
      receiptNumber: 'GRN000002',
      status: 'draft',
      postedAt: null,
      postedByName: null
    })
    serveReceiptList([
      makeReceiptListItem({ goodsReceiptId: 1, receiptNumber: 'GRN000001', status: 'posted' }),
      makeReceiptListItem({
        goodsReceiptId: 2,
        receiptNumber: 'GRN000002',
        status: 'draft',
        paymentStatus: null
      })
    ])
    fakeBackend.on('purchases:get-receipt', ({ goodsReceiptId }) =>
      goodsReceiptId === 1 ? posted : draft
    )

    renderApp('/purchases?tab=receipts')

    await user.click(await screen.findByText('GRN000002'))
    const draftDialog = await screen.findByRole('dialog', { name: 'Receipt GRN000002' })
    await within(draftDialog).findByText('Anand Wholesale')
    expect(within(draftDialog).queryByRole('button', { name: 'Print labels' })).toBeNull()
    await user.click(within(draftDialog).getByRole('button', { name: 'Close window' }))

    await user.click(screen.getByText('GRN000001'))
    const postedDialog = await screen.findByRole('dialog', { name: 'Receipt GRN000001' })
    await within(postedDialog).findByText('Anand Wholesale')
    expect(within(postedDialog).getByRole('button', { name: 'Print labels' })).toBeTruthy()
  })

  it('loads receipt items, supports Set all to 1 / Back to received, and prints edited selection', async () => {
    const user = userEvent.setup()
    const labelsDialog = await openPostedReceiptLabelsDialog(user)

    const soapCopies = within(labelsDialog).getByLabelText(
      'Labels for Neem Soap 100 g'
    ) as HTMLInputElement
    const dalCopies = within(labelsDialog).getByLabelText('Labels for Toor Dal') as HTMLInputElement
    expect(soapCopies.value).toBe('12')
    expect(dalCopies.value).toBe('1')
    expect(within(labelsDialog).getByText('SOAP-100 · 12 pcs received')).toBeTruthy()
    expect(within(labelsDialog).getByText('DAL-1K · 2.5 kg received')).toBeTruthy()

    await user.click(within(labelsDialog).getByRole('button', { name: 'Set all to 1' }))
    expect(soapCopies.value).toBe('1')
    expect(dalCopies.value).toBe('1')

    await user.click(within(labelsDialog).getByRole('button', { name: 'Back to received' }))
    expect(soapCopies.value).toBe('12')
    expect(dalCopies.value).toBe('1')

    await user.click(within(labelsDialog).getByLabelText('Print label for Neem Soap 100 g'))
    expect(soapCopies.value).toBe('0')

    await user.clear(dalCopies)
    await user.type(dalCopies, '5')
    await user.click(within(labelsDialog).getByRole('button', { name: 'Print 5 labels' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('labels:print').at(-1)).toEqual({
        items: [{ variantId: 20, copies: 5 }],
        sizeId: 'roll-50x30',
        fields: { ...DEFAULT_LABEL_FIELDS },
        packedDate: null
      })
    )
  })

  it('validates zero labels and >500 labels without sending a print job', async () => {
    const user = userEvent.setup()
    const labelsDialog = await openPostedReceiptLabelsDialog(user)

    await user.click(within(labelsDialog).getByLabelText('Print label for Neem Soap 100 g'))
    await user.click(within(labelsDialog).getByLabelText('Print label for Toor Dal'))

    await user.click(within(labelsDialog).getByRole('button', { name: 'Print label' }))
    expect(await within(labelsDialog).findByText('Choose at least one label.')).toBeTruthy()
    expect(fakeBackend.callsTo('labels:print')).toHaveLength(0)

    const soapCopies = within(labelsDialog).getByLabelText('Labels for Neem Soap 100 g')
    await user.clear(soapCopies)
    await user.type(soapCopies, '501')

    await user.click(within(labelsDialog).getByRole('button', { name: 'Print 501 labels' }))
    expect(
      await within(labelsDialog).findByText('Print at most 500 labels at a time. You have 501.')
    ).toBeTruthy()
    expect(fakeBackend.callsTo('labels:print')).toHaveLength(0)
  })

  it('shows Start at label for A4 sheet 24 labels and sends startAt, while roll omits startAt', async () => {
    const user = userEvent.setup()
    const labelsDialog = await openPostedReceiptLabelsDialog(user)

    expect(within(labelsDialog).queryByLabelText('Start at label')).toBeNull()

    await user.selectOptions(within(labelsDialog).getByLabelText('Label size'), 'a4-24')
    const startAtInput = await within(labelsDialog).findByLabelText('Start at label')
    await user.clear(startAtInput)
    await user.type(startAtInput, '5')

    await user.click(within(labelsDialog).getByRole('button', { name: 'Print 13 labels' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('labels:print').at(-1)).toEqual({
        items: [
          { variantId: 10, copies: 12 },
          { variantId: 20, copies: 1 }
        ],
        sizeId: 'a4-24',
        fields: { ...DEFAULT_LABEL_FIELDS },
        packedDate: null,
        startAt: 5
      })
    )

    // Reopen on roll size and print without startAt
    const receiptDialog = await screen.findByRole('dialog', { name: 'Receipt GRN000001' })
    await user.click(within(receiptDialog).getByRole('button', { name: 'Print labels' }))
    const reopenedDialog = await screen.findByRole('dialog', { name: 'Print labels · GRN000001' })
    expect(within(reopenedDialog).queryByLabelText('Start at label')).toBeNull()

    await user.click(within(reopenedDialog).getByRole('button', { name: 'Print 13 labels' }))
    await waitFor(() => expect(fakeBackend.callsTo('labels:print')).toHaveLength(2))
    expect(fakeBackend.callsTo('labels:print').at(-1)).not.toHaveProperty('startAt')
  })

  it('toggles Price and Packed date fields and hides Packed on when Packed date is unticked', async () => {
    const user = userEvent.setup()
    const labelsDialog = await openPostedReceiptLabelsDialog(user)

    const packedOnInput = within(labelsDialog).getByLabelText('Packed on')
    await user.type(packedOnInput, '2026-10-20')

    await user.click(within(labelsDialog).getByLabelText('Price'))
    await user.click(within(labelsDialog).getByLabelText('Packed date'))

    expect(within(labelsDialog).queryByLabelText('Packed on')).toBeNull()

    await user.click(within(labelsDialog).getByRole('button', { name: 'Print 13 labels' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('labels:print').at(-1)).toEqual({
        items: [
          { variantId: 10, copies: 12 },
          { variantId: 20, copies: 1 }
        ],
        sizeId: 'roll-50x30',
        fields: {
          ...DEFAULT_LABEL_FIELDS,
          price: false,
          packedDate: false
        },
        packedDate: null
      })
    )
  })

  it('shows preview warnings and summary, keeps print error in dialog, and toasts printer name', async () => {
    const user = userEvent.setup()
    let failPrint = true
    serveReceiptList([makeReceiptListItem()])
    fakeBackend.on('purchases:get-receipt', () => makeReceiptDetail())
    fakeBackend.on('printers:get-label-config', () => DEFAULT_CONFIG)
    fakeBackend.on('labels:preview', (input) =>
      makePreview({
        sizeId: input.sizeId ?? 'roll-50x30',
        labelCount: 13,
        pageCount: 2,
        warnings: ['The code of Neem Soap 100 g is too long to scan well on this label size.']
      })
    )
    fakeBackend.on('labels:print', () => {
      if (failPrint) {
        throw new AppError(
          'CONFLICT',
          'Choose a printer for labels first, in Settings → Label printer.'
        )
      }
      return {
        printed: true,
        printerName: 'TSC TE244',
        printMode: 'driver',
        paperWidthMm: 80,
        escPosByteLength: null,
        labelCount: 13
      }
    })

    renderApp('/purchases?tab=receipts')
    await user.click(await screen.findByText('GRN000001'))
    const receiptDialog = await screen.findByRole('dialog', { name: 'Receipt GRN000001' })
    await user.click(within(receiptDialog).getByRole('button', { name: 'Print labels' }))

    const labelsDialog = await screen.findByRole('dialog', { name: 'Print labels · GRN000001' })
    expect(
      await within(labelsDialog).findByText(
        'The code of Neem Soap 100 g is too long to scan well on this label size.'
      )
    ).toBeTruthy()
    // A roll has one label on each page, so only a sheet says how many pages it takes.
    expect(within(labelsDialog).queryByText(/on 2 pages/)).toBeNull()
    await user.selectOptions(within(labelsDialog).getByLabelText('Label size'), 'a4-24')
    expect(await within(labelsDialog).findByText('13 labels on 2 pages')).toBeTruthy()

    await user.click(within(labelsDialog).getByRole('button', { name: 'Print 13 labels' }))
    expect(
      await within(labelsDialog).findByText(
        'Choose a printer for labels first, in Settings → Label printer.'
      )
    ).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Print labels · GRN000001' })).toBeTruthy()

    failPrint = false
    await user.click(within(labelsDialog).getByRole('button', { name: 'Print 13 labels' }))
    expect(await screen.findByText('Sent 13 labels to TSC TE244.')).toBeTruthy()
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Print labels · GRN000001' })).toBeNull()
    )
  })
})

describe('LabelPrinterSection on SettingsPage', () => {
  it('shows connected saved printer and saves changed size and fields', async () => {
    const user = userEvent.setup()
    fakeBackend.on('printers:list', () => [
      { name: 'TSC-TE244', displayName: 'TSC TE244', isDefault: false }
    ])
    fakeBackend.on('printers:get-label-config', () => ({
      printerName: 'TSC-TE244',
      sizeId: 'roll-50x30',
      fields: { ...DEFAULT_LABEL_FIELDS }
    }))
    fakeBackend.on('printers:set-label-config', (input) => input)

    renderApp('/settings')
    const card = await screen.findByRole('region', { name: 'Label printer' })
    await within(card).findByLabelText('Printer')

    const printerSelect = within(card).getByLabelText('Printer') as HTMLSelectElement
    expect(printerSelect.value).toBe('TSC-TE244')
    expect(within(card).queryByRole('option', { name: /not connected/i })).toBeNull()

    await user.selectOptions(within(card).getByLabelText('Label size'), 'a4-65')
    await user.click(within(card).getByLabelText('SKU'))
    await user.click(within(card).getByLabelText('Packed date'))
    await user.click(within(card).getByRole('button', { name: 'Save label printer settings' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('printers:set-label-config').at(-1)).toEqual({
        printerName: 'TSC-TE244',
        sizeId: 'a4-65',
        fields: {
          ...DEFAULT_LABEL_FIELDS,
          sku: true,
          packedDate: false
        }
      })
    )
    expect(await screen.findByText('Label printer settings saved.')).toBeTruthy()
  })

  it('marks a saved printer missing from the list as (not connected)', async () => {
    fakeBackend.on('printers:list', () => [
      { name: 'EPSON-TM-T82', displayName: 'Epson TM-T82', isDefault: true }
    ])
    fakeBackend.on('printers:get-label-config', () => ({
      printerName: 'OLD-LABEL-PRINTER',
      sizeId: 'roll-50x30',
      fields: { ...DEFAULT_LABEL_FIELDS }
    }))

    renderApp('/settings')
    const card = await screen.findByRole('region', { name: 'Label printer' })
    await within(card).findByLabelText('Printer')

    const printerSelect = within(card).getByLabelText('Printer') as HTMLSelectElement
    expect(printerSelect.value).toBe('OLD-LABEL-PRINTER')
    expect(
      within(card).getByRole('option', { name: 'OLD-LABEL-PRINTER (not connected)' })
    ).toBeTruthy()
  })

  it('renders read-only for a user without settings.edit', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('manager') }
    fakeBackend.on('printers:get-label-config', () => DEFAULT_CONFIG)

    renderApp('/settings')
    const card = await screen.findByRole('region', { name: 'Label printer' })
    await within(card).findByLabelText('Printer')

    expect(within(card).getByLabelText('Printer').matches(':disabled')).toBe(true)
    expect(within(card).getByLabelText('Label size').matches(':disabled')).toBe(true)
    expect(within(card).getByLabelText('Price').matches(':disabled')).toBe(true)
    expect(within(card).queryByRole('button', { name: 'Save label printer settings' })).toBeNull()
  })
})

describe('ProductDialog Print label availability', () => {
  it('shows Print label in the product window even when the grocery module is off', async () => {
    const user = userEvent.setup()
    const product: ProductDetail = {
      productId: 1,
      name: 'Cotton Shirt',
      categoryId: null,
      taxClassId: 2,
      hsnCode: '6205',
      tracksInventory: true,
      returnable: true,
      active: true,
      createdAt: 0,
      updatedAt: 0,
      variants: [
        {
          variantId: 7,
          variantName: 'Large',
          sku: 'SHIRT-L',
          unitCode: 'pcs',
          sellingPriceMinor: 79_900,
          mrpMinor: 89_900,
          costPriceMinor: 50_000,
          reorderLevelMilli: 2_000,
          barcodes: ['8901234000099'],
          active: true,
          onHandMilli: 10_000,
          hasHistory: false
        }
      ]
    }
    fakeBackend.on('store:get-profile', () => ({ ...STORE, enabledModules: [] }))
    fakeBackend.on('products:list', () => ({
      items: [
        {
          variantId: 7,
          productId: 1,
          productName: 'Cotton Shirt',
          variantName: 'Large',
          sku: 'SHIRT-L',
          barcodes: ['8901234000099'],
          categoryName: null,
          unitCode: 'pcs',
          sellingPriceMinor: 79_900,
          mrpMinor: 89_900,
          tracksInventory: true,
          onHandMilli: 10_000,
          active: true
        }
      ],
      total: 1
    }))
    fakeBackend.on('products:get', () => product)

    renderApp('/products')
    await user.click(await screen.findByText('Cotton Shirt'))

    expect(await screen.findByRole('button', { name: 'Print label for Large' })).toBeTruthy()
  })
})
