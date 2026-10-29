import { dayjs } from 'src/components/date/dayjs'

export const SHOWCASE_TIMEZONE = 'Europe/Prague'

const CUSTOMERS = [
  'Adéla Horáková',
  'Bohumil Dvořák',
  'Čeněk Novotný',
  'Dana Procházková',
  'Eliška Kučerová',
  'František Veselý',
  'Gabriela Krejčí',
  'Hana Marková',
  'Ivan Pokorný',
  'Jana Svobodová',
  'Karel Černý',
  'Lucie Němcová',
  'Martin Beneš',
  'Šárka Fialová',
] as const

export const customerOptions = CUSTOMERS.map((name, index) => ({ value: `customer-${index.toString()}`, label: name }))

const SHOWN_MONTHS_BACK = 2
const SHOWN_MONTHS_AHEAD = 6
const SOLD_OUT_EVERY = 5

// Static showcase availability: every fifth day and every Sunday are sold out, the rest has something free.
export const showcaseAvailability = () => {
  const today = dayjs().tz(SHOWCASE_TIMEZONE).startOf('day')
  const first = today.subtract(SHOWN_MONTHS_BACK, 'month').startOf('month')
  const last = today.add(SHOWN_MONTHS_AHEAD, 'month').endOf('month')
  const entries: [string, 'free' | 'soldOut'][] = []
  for (let day = first; !day.isAfter(last, 'day'); day = day.add(1, 'day')) {
    const soldOut = day.date() % SOLD_OUT_EVERY === 0 || day.day() === 0
    entries.push([day.format('YYYY-MM-DD'), soldOut ? 'soldOut' : 'free'])
  }
  return Object.fromEntries(entries)
}
