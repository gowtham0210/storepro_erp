import { describe, expect, it } from 'vitest'
import { customerInputSchema } from './customers'

const base = { name: 'Anand Stores', phone: null, email: null, address: null }

describe('customer input: the state (GST phase C)', () => {
  it('takes a state on the GST list, none, or an empty choice', () => {
    expect(
      customerInputSchema.parse({ ...base, taxRegistrationNumber: null, stateCode: '33' }).stateCode
    ).toBe('33')
    expect(
      customerInputSchema.parse({ ...base, taxRegistrationNumber: null }).stateCode
    ).toBeUndefined()
    expect(
      customerInputSchema.parse({ ...base, taxRegistrationNumber: null, stateCode: '' }).stateCode
    ).toBeNull()
    expect(
      customerInputSchema.parse({ ...base, taxRegistrationNumber: null, stateCode: null }).stateCode
    ).toBeNull()
  })

  it('refuses a code that is not a state', () => {
    for (const stateCode of ['99', '3', 'TN']) {
      expect(
        customerInputSchema.safeParse({ ...base, taxRegistrationNumber: null, stateCode }).success
      ).toBe(false)
    }
  })
})
