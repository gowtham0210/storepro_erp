import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TEMPLATES,
  SHARE_TYPES,
  mailUrl,
  renderTemplate,
  unknownVariables,
  whatsappUrl
} from './messageTemplates'

describe('message templates (M33-03)', () => {
  it('has a default for every kind, using only known variables', () => {
    for (const type of SHARE_TYPES) {
      expect(DEFAULT_TEMPLATES[type].length).toBeGreaterThan(20)
      expect(unknownVariables(DEFAULT_TEMPLATES[type])).toEqual([])
    }
  })

  it('fills the variables in', () => {
    expect(
      renderTemplate('Hi {customer}, invoice {number} for {amount} from {store}.', {
        customer: 'Anand',
        number: 'INV000001',
        amount: '₹1,180.00',
        store: 'Sri Stores'
      })
    ).toBe('Hi Anand, invoice INV000001 for ₹1,180.00 from Sri Stores.')
  })

  it('leaves a gap tidy when a value is missing, and keeps an unknown word as typed', () => {
    expect(renderTemplate('It is valid until {due}.', { due: null })).toBe('It is valid until.')
    expect(renderTemplate('Hello {nobody}.', {})).toBe('Hello {nobody}.')
    expect(unknownVariables('Hello {nobody} and {customer} {Number}')).toEqual(['nobody', 'Number'])
  })

  it('builds a WhatsApp link, adding 91 to a 10-digit number', () => {
    expect(whatsappUrl('98400 12345', 'Hi there')).toBe(
      'https://wa.me/919840012345?text=Hi%20there'
    )
    expect(whatsappUrl('+91 98400-12345', 'x')).toBe('https://wa.me/919840012345?text=x')
    expect(whatsappUrl('09840012345', 'x')).toBe('https://wa.me/919840012345?text=x')
    expect(whatsappUrl('+971 50 123 4567', 'x')).toBe('https://wa.me/971501234567?text=x')
  })

  it('writes the message safely into the link', () => {
    const url = whatsappUrl('9840012345', 'A&B = ₹100?\nNew line')!
    expect(url).toContain('A%26B%20%3D%20%E2%82%B9100%3F%0ANew%20line')
    expect(url.includes(' ')).toBe(false)
  })

  it('refuses a number that cannot be a phone number', () => {
    expect(whatsappUrl('12345', 'x')).toBeNull()
    expect(whatsappUrl('', 'x')).toBeNull()
    expect(whatsappUrl('not a number', 'x')).toBeNull()
    expect(whatsappUrl('1234567890123456789', 'x')).toBeNull()
  })

  it('builds a mail link, and refuses a bad address', () => {
    expect(mailUrl('anand@example.com', 'Invoice INV1', 'Hello\nThanks')).toBe(
      'mailto:anand@example.com?subject=Invoice%20INV1&body=Hello%0AThanks'
    )
    expect(mailUrl('anand@example', 's', 'b')).toBeNull()
    expect(mailUrl('a@b.com, c@d.com', 's', 'b')).toBeNull()
    expect(mailUrl('', 's', 'b')).toBeNull()
  })
})
