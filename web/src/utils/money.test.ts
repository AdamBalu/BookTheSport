import { addOnsCreateBodyPriceMinorMax } from 'src/api/zod/catalogue/catalogue.zod'

import { currencySymbol, formatMoney, moneyInput, parseMoney } from './money'

describe('parseMoney', () => {
  it.each([
    ['50', 5000],
    ['12,50', 1250],
    ['12.5', 1250],
    ['0', 0],
    ['1 000', 100000],
    ['100000', addOnsCreateBodyPriceMinorMax],
    ['12.505', null],
    ['-5', null],
    ['1,000', null],
    ['12,', null],
    ['třicet', null],
    ['', null],
  ])('reads %j as %j minor units', (text, minor) => {
    expect(parseMoney(text)).toBe(minor)
  })

  it('reads the price ceiling and the next amount above it', () => {
    expect(parseMoney('100000')).toBe(addOnsCreateBodyPriceMinorMax)
    expect((parseMoney('100000,01') ?? 0) > addOnsCreateBodyPriceMinorMax).toBe(true)
  })
})

describe('moneyInput', () => {
  it.each([
    ['cs', 5000, '50'],
    ['cs', 1250, '12,50'],
    ['en', 1250, '12.50'],
    ['en', 100000, '1000'],
    ['cs', addOnsCreateBodyPriceMinorMax, '100000'],
  ])('writes %s %j as %j and reads it back', (locale, minor, text) => {
    expect(moneyInput(minor, locale)).toBe(text)
    expect(parseMoney(moneyInput(minor, locale))).toBe(minor)
  })
})

describe('formatMoney', () => {
  it('writes whole amounts without decimals and others with two, in the centre currency', () => {
    expect(formatMoney(8000, 'CZK', 'cs')).toBe('80 Kč')
    expect(formatMoney(1250, 'CZK', 'cs')).toBe('12,50 Kč')
    expect(formatMoney(1250, 'EUR', 'en')).toBe('€12.50')
    expect(currencySymbol('CZK', 'cs')).toBe('Kč')
  })
})
