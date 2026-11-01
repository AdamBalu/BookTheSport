import { Injectable } from '@nestjs/common'

import { Language } from '../../../generated/prisma'
import { todayIn } from '../../catalogue/availability/local-time'
import { textCell } from '../../common/csv/csv-cell'

/** A row of the list export as read: its `self` person is the first of `people`. */
export interface CustomerCsvProfile {
  id: string
  customerNumber: string
  emailNormalized: string | null
  phoneE164: string | null
  language: Language
  createdAt: Date
  people: { firstName: string; lastName: string }[]
}

export interface CustomerCsvExtra {
  /** The names of the groups valid today, per profile. */
  groups: ReadonlyMap<string, readonly string[]>
  /** The current marketing consent, per profile; none recorded reads as no. */
  marketing: ReadonlyMap<string, boolean>
  /** The credit balance in minor units, per profile; none reads as 0. */
  credit: ReadonlyMap<string, number>
  timezone: string
  language: Language
}

const HEADERS: Record<Language, readonly string[]> = {
  cs: [
    'Číslo zákazníka',
    'Jméno',
    'Příjmení',
    'E-mail',
    'Telefon',
    'Jazyk',
    'Skupiny',
    'Marketingový souhlas',
    'Vytvořeno',
    'Kredit',
  ],
  en: [
    'Customer number',
    'First name',
    'Last name',
    'E-mail',
    'Phone',
    'Language',
    'Groups',
    'Marketing',
    'Created',
    'Credit',
  ],
}

const YES_NO: Record<Language, Record<'yes' | 'no', string>> = {
  cs: { yes: 'ano', no: 'ne' },
  en: { yes: 'yes', no: 'no' },
}

const PHONE_E164 = /^\+\d+$/

/** A number Excel in Czech reads: a decimal comma, never a text cell. */
const money = (minor: number): string => (minor / 100).toFixed(2).replace('.', ',')

/** A stored E.164 number is digits behind a plus and cannot run as a formula, so it keeps its plus without the guard. */
const phoneCell = (value: string | null): string => {
  if (value === null) return ''
  return PHONE_E164.test(value) ? value : textCell(value)
}

/** The list export's cells (design §2.5): every entered text goes through the shared cell guard. */
@Injectable()
export class CustomerCsvMapper {
  toRows(profiles: readonly CustomerCsvProfile[], extra: CustomerCsvExtra): string[][] {
    const yesNo = YES_NO[extra.language]
    return [
      [...HEADERS[extra.language]],
      ...profiles.map((profile) => {
        const person = profile.people.at(0)
        return [
          textCell(profile.customerNumber),
          textCell(person?.firstName ?? ''),
          textCell(person?.lastName ?? ''),
          textCell(profile.emailNormalized ?? ''),
          phoneCell(profile.phoneE164),
          profile.language,
          textCell((extra.groups.get(profile.id) ?? []).join(', ')),
          extra.marketing.get(profile.id) === true ? yesNo.yes : yesNo.no,
          todayIn(extra.timezone, profile.createdAt),
          money(extra.credit.get(profile.id) ?? 0),
        ]
      }),
    ]
  }
}
