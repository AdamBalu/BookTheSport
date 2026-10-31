import { Currency, Language } from '../../../generated/prisma'

const WEEKDAYS: Readonly<Record<Language, readonly string[]>> = {
  cs: ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
}

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const partsOf = (date: string) => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  return { year, month, day }
}

/** A local date without its weekday: "30. 9. 2027" / "30 Sep 2027". */
export const mailDate = (date: string, language: Language): string => {
  const { year, month, day } = partsOf(date)
  const forms: Record<Language, string> = {
    cs: `${String(day)}. ${String(month)}. ${String(year)}`,
    en: `${String(day)} ${MONTHS_EN[month - 1] ?? ''} ${String(year)}`,
  }
  return forms[language]
}

/** A local date with its weekday: "čt 12. 11. 2026" / "Thu 12 Nov 2026". */
export const mailDay = (date: string, language: Language): string => {
  const { year, month, day } = partsOf(date)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return `${WEEKDAYS[language][weekday] ?? ''} ${mailDate(date, language)}`
}

const MINOR_PER_MAJOR = 100

/** As the web's `formatMoney` (NFR-9): whole amounts without decimals ("320 Kč", "€16"), else two. */
export const mailMoney = (minor: number, currency: Currency, language: Language): string =>
  new Intl.NumberFormat(language, {
    style: 'currency',
    currency,
    minimumFractionDigits: minor % MINOR_PER_MAJOR === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / MINOR_PER_MAJOR)

const GROUPED_PHONE = /^(\+42[01])(\d{3})(\d{3})(\d{3})$/

/** As the web's `formatPhone`: "+420 500 100 200" for Czech and Slovak numbers, others as stored. */
export const mailPhone = (phone: string): string => GROUPED_PHONE.exec(phone)?.slice(1).join(' ') ?? phone
