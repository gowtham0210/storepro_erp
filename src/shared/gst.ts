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
