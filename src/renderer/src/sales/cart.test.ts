import { describe, expect, it } from 'vitest'
import type { ItemLookup } from '@shared/ipc/contract'
import { stockAfterBill, type CartLine } from './cart'

const PIECE_ITEM: ItemLookup = {
  variantId: 10,
  productId: 1,
  name: 'Biscuits Piece',
  sku: 'BISC-P',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 1000,
  mrpMinor: 1000,
  taxClassId: 2,
  tracksInventory: true,
  onHandMilli: 17_000,
  reorderLevelMilli: null
}

function makeBoxItem(
  stockOnHandMilli = 17_000,
  stockReorderLevelMilli: number | null = null
): ItemLookup {
  return {
    variantId: 11,
    productId: 1,
    name: 'Biscuits Box',
    sku: 'BISC-B',
    unitCode: 'box',
    allowsFraction: false,
    sellingPriceMinor: 11_000,
    mrpMinor: 12_000,
    taxClassId: 2,
    tracksInventory: true,
    onHandMilli: Math.floor(stockOnHandMilli / 12_000) * 1000,
    reorderLevelMilli: null,
    packStock: {
      stockVariantId: PIECE_ITEM.variantId,
      stockName: 'Piece',
      stockUnitCode: 'pcs',
      factorMilli: 12_000,
      stockOnHandMilli,
      stockReorderLevelMilli
    }
  }
}

function makeLine(
  item: ItemLookup,
  quantityMilli: number,
  documentItems?: CartLine['documentItems']
): CartLine {
  return {
    variantId: item.variantId,
    item,
    quantityMilli,
    unitPriceMinor: item.sellingPriceMinor,
    discount: null,
    priceLocked: false,
    price: null,
    serials: [],
    ...(documentItems === undefined ? {} : { documentItems })
  }
}

describe('stockAfterBill', () => {
  it('counts 1 box + 5 pcs of 17 pcs together as 0 left and not short', () => {
    const boxLine = makeLine(makeBoxItem(17_000), 1000)
    const pieceLine = makeLine(PIECE_ITEM, 5000)
    const lines = [boxLine, pieceLine]

    expect(stockAfterBill(boxLine, lines)).toEqual({
      leftMilli: 0,
      unitCode: 'pcs',
      short: false,
      low: false
    })
    expect(stockAfterBill(pieceLine, lines)).toEqual({
      leftMilli: 0,
      unitCode: 'pcs',
      short: false,
      low: false
    })
  })

  it('marks both lines short when 1 box + 6 pcs exceeds 17 pcs', () => {
    const boxLine = makeLine(makeBoxItem(17_000), 1000)
    const pieceLine = makeLine(PIECE_ITEM, 6000)
    const lines = [boxLine, pieceLine]

    expect(stockAfterBill(boxLine, lines)).toEqual({
      leftMilli: -1000,
      unitCode: 'pcs',
      short: true,
      low: false
    })
    expect(stockAfterBill(pieceLine, lines)).toEqual({
      leftMilli: -1000,
      unitCode: 'pcs',
      short: true,
      low: false
    })
  })

  it('uses the smaller pack low-stock level on linked and piece lines', () => {
    const boxLine = makeLine(makeBoxItem(17_000, 5000), 1000)
    const pieceLine = makeLine({ ...PIECE_ITEM, reorderLevelMilli: 5000 }, 1000)
    const lines = [boxLine, pieceLine]

    // 17 - (12 + 1) = 4 <= 5 -> low
    expect(stockAfterBill(boxLine, lines)).toEqual({
      leftMilli: 4000,
      unitCode: 'pcs',
      short: false,
      low: true
    })
    expect(stockAfterBill(pieceLine, lines)).toEqual({
      leftMilli: 4000,
      unitCode: 'pcs',
      short: false,
      low: true
    })

    // 18 - 12 = 6 > 5 -> not low
    const aboveLow = makeLine(makeBoxItem(18_000, 5000), 1000)
    expect(stockAfterBill(aboveLow, [aboveLow])).toEqual({
      leftMilli: 6000,
      unitCode: 'pcs',
      short: false,
      low: false
    })
  })

  it('leaves out goods already out on delivery challans', () => {
    const challanBox = makeLine(makeBoxItem(17_000), 1000, [
      { documentItemId: 1, leftMilli: 1000, unitPriceMinor: 11_000, goodsOut: true }
    ])
    const pieceLine = makeLine(PIECE_ITEM, 5000)

    expect(stockAfterBill(challanBox, [challanBox, pieceLine])).toEqual({
      leftMilli: 12_000,
      unitCode: 'pcs',
      short: false,
      low: false
    })
    expect(stockAfterBill(pieceLine, [challanBox, pieceLine])).toEqual({
      leftMilli: 12_000,
      unitCode: 'pcs',
      short: false,
      low: false
    })

    // Partial challan: 2 boxes where 1 is already out on a challan + 5 pcs = 17 pcs leaving.
    const partialChallanBox = makeLine(makeBoxItem(17_000), 2000, [
      { documentItemId: 1, leftMilli: 1000, unitPriceMinor: 11_000, goodsOut: true }
    ])
    expect(stockAfterBill(partialChallanBox, [partialChallanBox, pieceLine])).toEqual({
      leftMilli: 0,
      unitCode: 'pcs',
      short: false,
      low: false
    })
  })

  it('keeps normal and untracked items unchanged, and counts duplicate normal lines together', () => {
    const soap: ItemLookup = {
      variantId: 20,
      productId: 2,
      name: 'Neem Soap',
      sku: 'SOAP-1',
      unitCode: 'pcs',
      allowsFraction: false,
      sellingPriceMinor: 4500,
      mrpMinor: null,
      taxClassId: 2,
      tracksInventory: true,
      onHandMilli: 10_000,
      reorderLevelMilli: 5000
    }
    const line1 = makeLine(soap, 5000)
    expect(stockAfterBill(line1, [line1])).toEqual({
      leftMilli: 5000,
      unitCode: 'pcs',
      short: false,
      low: true
    })

    const line2 = makeLine(soap, 6000)
    expect(stockAfterBill(line1, [line1, line2])).toEqual({
      leftMilli: -1000,
      unitCode: 'pcs',
      short: true,
      low: false
    })

    const untracked = makeLine({ ...soap, tracksInventory: false, onHandMilli: null }, 1000)
    expect(stockAfterBill(untracked, [untracked])).toBeNull()
  })
})
