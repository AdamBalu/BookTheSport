import { describe, expect, it } from 'vitest'

import { editedNumber, numberText, pastedNumber } from './numberInput'

const HOURS = ['h', 'hodin']

describe('pastedNumber', () => {
  it.each([
    ['24', '24'],
    ['  24\n', '24'],
    ['24 h', '24'],
    ['24h', '24'],
    ['24 H', '24'],
    ['24 h před začátkem', '24'],
    ['1 000', '1000'],
  ])('reads %j in an hours field as %s', (text, number) => {
    expect(pastedNumber(text, 'whole', HOURS)).toBe(number)
  })

  it.each([
    '12,5',
    '10 min',
    '10 min před začátkem',
    '24 před začátkem',
    'abc',
    '',
    '-5',
    '24 h 30 min',
    'tel. 24',
    '24.',
  ])('refuses %j in a whole-number hours field', (text) => {
    expect(pastedNumber(text, 'whole', HOURS)).toBeNull()
  })

  it('reads the unit of a minutes field and no other', () => {
    expect(pastedNumber('36 min', 'whole', ['min'])).toBe('36')
    expect(pastedNumber('36 h', 'whole', ['min'])).toBeNull()
  })

  it.each([
    ['12,5', '12,5'],
    ['12.5', '12.5'],
    ['12,5 %', '12,5'],
    ['1 000 Kč', '1000'],
    ['1 000,50 Kč', '1000,50'],
    ['1,000.50', '1,000.50'],
    ['CZK 1,000.50', '1,000.50'],
    ['€12.50', '12.50'],
  ])('reads %j in a decimal field as %s', (text, number) => {
    expect(pastedNumber(text, 'decimal', ['%', 'Kč', 'CZK', '€'])).toBe(number)
  })

  it.each(['1,2,3', '12,5 min', 'Kč', ',5'])('refuses %j in a decimal field', (text) => {
    expect(pastedNumber(text, 'decimal', ['Kč'])).toBeNull()
  })

  it('takes a bare number where the field has no unit, and no word', () => {
    expect(pastedNumber('5', 'whole')).toBe('5')
    expect(pastedNumber('5 h', 'whole')).toBeNull()
  })
})

describe('typing stays as it was', () => {
  it('keeps only what the field reads', () => {
    expect(numberText('12,5 h', 'whole')).toBe('125')
    expect(numberText('12,5 h', 'decimal')).toBe('12,5')
  })

  it('leaves the field as it was when an edit has no digit', () => {
    expect(editedNumber('x', '24', 'whole')).toBe('24')
    expect(editedNumber('', '24', 'whole')).toBe('')
  })
})
