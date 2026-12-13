/** GST state codes: the first two digits of a GSTIN. */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh'
}

/** 15 characters: 2 digit state, 10 character PAN, entity number, Z, check character. */
const GSTIN = /^(\d{2})[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/

export function normaliseGstin(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, '').toUpperCase()
}

/** True when the text has the shape of a GSTIN with a real state code. (The check character is not verified.) */
export function isGstinShape(text: string | null | undefined): boolean {
  const match = GSTIN.exec(normaliseGstin(text))
  return match !== null && match[1] !== undefined && match[1] in GST_STATES
}

/** "33 Tamil Nadu" for a GSTIN, or null when it is not one. */
export function placeOfSupply(gstin: string | null | undefined): string | null {
  if (!isGstinShape(gstin)) return null
  const code = normaliseGstin(gstin).slice(0, 2)
  return `${code}-${GST_STATES[code]}`
}

/** What decides the tax for a sale: the buyer's state and what the cashier chose. */
export interface SupplyInput {
  /** The store's two-digit GST state code. */
  storeStateCode: string
  /** The buyer's GSTIN, if any. */
  buyerGstin?: string | null | undefined
  /** The buyer's state when the delivery goes to a state the GSTIN does not show. */
  buyerStateCode?: string | null | undefined
  /**
   * The cashier's choice. `intra`: the buyer collects the goods here. `inter`: the goods are
   * delivered to the buyer's state. Left out: decided from the GSTIN.
   */
  override?: 'intra' | 'inter' | null | undefined
}

export interface SupplyDecision {
  supply: 'intra' | 'inter'
  /** The two-digit state code printed as the place of supply and kept on the sale. */
  placeOfSupplyCode: string
  /** `gstin` (decided from the buyer's GSTIN), `store` (nothing to go on) or `chosen`. */
  basis: 'gstin' | 'store' | 'chosen'
}

/**
 * GST phase C, section 3: where the goods are supplied, and so whether the tax is CGST + SGST or
 * IGST. By default a buyer with a GSTIN in another state is charged IGST and everyone else is
 * supplied in the store's state. The cashier can change it either way. Choosing `inter` needs a
 * buyer's state different from the store's. One decision for the whole invoice.
 */
export function supplyFor(input: SupplyInput): SupplyDecision {
  const store = input.storeStateCode
  if (!(store in GST_STATES)) throw new RangeError(`The store's state code ${store} is not valid`)
  const gstinState = isGstinShape(input.buyerGstin)
    ? normaliseGstin(input.buyerGstin).slice(0, 2)
    : null
  const explicit = input.buyerStateCode ?? null
  if (explicit !== null && !(explicit in GST_STATES)) {
    throw new RangeError(`The buyer's state code ${explicit} is not valid`)
  }
  // A GSTIN is the stronger fact; a typed state fills in when there is no GSTIN.
  const buyerState = gstinState ?? explicit
  const override = input.override ?? null

  if (override === 'intra') return { supply: 'intra', placeOfSupplyCode: store, basis: 'chosen' }
  if (override === 'inter') {
    if (buyerState === null || buyerState === store) {
      throw new RangeError('IGST needs a buyer in another state. Choose the buyer’s state first.')
    }
    return { supply: 'inter', placeOfSupplyCode: buyerState, basis: 'chosen' }
  }
  if (gstinState !== null && gstinState !== store) {
    return { supply: 'inter', placeOfSupplyCode: gstinState, basis: 'gstin' }
  }
  return {
    supply: 'intra',
    placeOfSupplyCode: store,
    basis: gstinState === null ? 'store' : 'gstin'
  }
}
