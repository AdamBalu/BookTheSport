import { getI18n } from 'react-i18next'

import { periodName, renewName } from './passes.format'

describe('a membership period, in words', () => {
  const cs = () => getI18n().getFixedT('cs')
  const en = () => getI18n().getFixedT('en')

  it.each([
    [1, 'Měsíční', 'o měsíc'],
    [2, '2 měsíce', 'o 2 měsíce'],
    [5, '5 měsíců', 'o 5 měsíců'],
    [6, '6 měsíců', 'o 6 měsíců'],
    [12, 'Roční', 'o rok'],
    [36, '36 měsíců', 'o 36 měsíců'],
  ])('declines %i months in Czech', (months, name, renew) => {
    expect(periodName(months, cs())).toBe(name)
    expect(renewName(months, cs())).toBe(renew)
  })

  it.each([
    [1, 'Monthly', 'for a month'],
    [2, '2 months', 'for 2 months'],
    [5, '5 months', 'for 5 months'],
    [12, 'Yearly', 'for a year'],
  ])('reads %i months in English', (months, name, renew) => {
    expect(periodName(months, en())).toBe(name)
    expect(renewName(months, en())).toBe(renew)
  })

  it.each([
    [1, '1 měsíc'],
    [2, '2 měsíce'],
    [5, '5 měsíců'],
    [12, '12 měsíců'],
  ])('reads %i months in a product list, in Czech', (months, text) => {
    expect(cs()('products.months', { count: months })).toBe(text)
  })
})
