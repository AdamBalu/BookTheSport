/**
 * The day as a file for Excel in Czech (payments design §2.14): the shared cell guard and file shape, a decimal comma.
 * No customer names, by construction: a row here has no field for one. Pure.
 */
import { csvFile, textCell } from '../../common/csv/csv-cell'
import { DailyItemDto } from './daily-payments.dto'
import { DailyItemKindEnum, DailyMethodEnum, DailyRowKindEnum } from './daily-payments.enum'

export interface DailyCsvRow {
  /** `17:22`, the centre's clock. */
  time: string
  kind: DailyRowKindEnum
  item: DailyItemDto
  method: DailyMethodEnum
  staffName: string | null
  amountMinor: number
  documentNumber: string | null
}

type DailyCsvLanguage = 'cs' | 'en'

interface DailyCsvCopy {
  headers: readonly string[]
  methods: Record<DailyMethodEnum, string>
  items: Record<DailyItemKindEnum, string>
  refund: string
  withFee: string
}

const COPY: Record<DailyCsvLanguage, DailyCsvCopy> = {
  cs: {
    headers: ['Čas', 'Položka', 'Způsob', 'Personál', 'Částka', 'Číslo dokladu'],
    methods: {
      [DailyMethodEnum.CASH]: 'Hotově',
      [DailyMethodEnum.CARD_TERMINAL]: 'Terminál',
      [DailyMethodEnum.ONLINE]: 'Online',
      [DailyMethodEnum.VOUCHER]: 'Poukaz',
      [DailyMethodEnum.CREDIT]: 'Z kreditu',
    },
    items: {
      [DailyItemKindEnum.BOOKING]: 'Rezervace',
      [DailyItemKindEnum.FEE]: 'Storno poplatek',
      [DailyItemKindEnum.PRODUCT]: 'Produkt',
      [DailyItemKindEnum.CREDIT_TOP_UP]: 'Dobití kreditu',
      [DailyItemKindEnum.CREDIT_PAYOUT]: 'Výplata kreditu',
      [DailyItemKindEnum.OTHER]: 'Jiná položka',
    },
    refund: 'Vrácení',
    withFee: 'dluh',
  },
  en: {
    headers: ['Time', 'Item', 'Method', 'Staff', 'Amount', 'Document number'],
    methods: {
      [DailyMethodEnum.CASH]: 'Cash',
      [DailyMethodEnum.CARD_TERMINAL]: 'Terminal',
      [DailyMethodEnum.ONLINE]: 'Online',
      [DailyMethodEnum.VOUCHER]: 'Voucher',
      [DailyMethodEnum.CREDIT]: 'From credit',
    },
    items: {
      [DailyItemKindEnum.BOOKING]: 'Booking',
      [DailyItemKindEnum.FEE]: 'Cancellation fee',
      [DailyItemKindEnum.PRODUCT]: 'Product',
      [DailyItemKindEnum.CREDIT_TOP_UP]: 'Credit top-up',
      [DailyItemKindEnum.CREDIT_PAYOUT]: 'Credit payout',
      [DailyItemKindEnum.OTHER]: 'Other item',
    },
    refund: 'Refund',
    withFee: 'debt',
  },
}

const money = (minor: number): string => (minor / 100).toFixed(2).replace('.', ',')

const itemText = (row: DailyCsvRow, copy: DailyCsvCopy): string => {
  // A product's own name says it all; a court needs the word in front of it.
  const named = row.item.kind === DailyItemKindEnum.PRODUCT && row.item.names.length > 0
  const words = [named ? '' : copy.items[row.item.kind], row.item.names.join(', ')].filter((word) => word !== '')
  const item = `${words.join(' ')}${row.item.withFee ? ` + ${copy.withFee}` : ''}`
  return row.kind === DailyRowKindEnum.REFUND ? `${copy.refund} · ${item}` : item
}

/** The file's text: a header in the centre's language, then the rows in the given order. */
export function toDailyCsv(rows: readonly DailyCsvRow[], language: DailyCsvLanguage): string {
  const copy = COPY[language]
  const lines = rows.map((row) => [
    row.time,
    textCell(itemText(row, copy)),
    copy.methods[row.method],
    textCell(row.staffName ?? ''),
    money(row.amountMinor),
    textCell(row.documentNumber ?? ''),
  ])
  return csvFile([copy.headers, ...lines])
}
