import { FormatFile } from '../format.types'
import {
  activityColumn,
  currencyColumn,
  customerColumn,
  DATE,
  ID,
  idColumn,
  MONEY,
  optional,
  POSITIVE,
  ref,
  required,
  WHOLE,
} from './columns'

const HOLDING_BASE = {
  stage: 'C',
  importClass: 'M',
  requiredFile: false,
  status: 'ready',
  waitsFor: null,
} as const

const productColumn = (): FormatFile['columns'][number] =>
  required('product_id', ref('products'), 'ID produktu ze souboru products.', 'Product id from products.')

/** Stage C of design §3.3 (§7.7, passes design §9.5). */
export const HOLDING_FILES: readonly FormatFile[] = [
  {
    ...HOLDING_BASE,
    file: 'passes',
    entityType: 'pass',
    naturalKey: null,
    idRepeats: true,
    guide: {
      cs: 'Permanentky zákazníků. Permanentka na víc aktivit má víc řádků se stejným ID.',
      en: "Customers' passes. A pass for several activities has several rows with one id.",
    },
    columns: [
      idColumn(),
      productColumn(),
      customerColumn(),
      activityColumn(),
      required('valid_from', DATE, 'Platí od.', 'Valid from.'),
      optional('valid_until', DATE, 'Platí do.', 'Valid until.'),
      optional('uses_total', POSITIVE, 'Kolik vstupů měla.', 'Uses it had.'),
      required('uses_remaining', WHOLE, 'Kolik vstupů zbývá.', 'Uses remaining.'),
      optional('minutes_per_use', POSITIVE, 'Minut na jeden vstup.', 'Minutes per use.'),
      optional('value_per_use', MONEY, 'Hodnota jednoho vstupu.', 'Value of one use.'),
      currencyColumn(),
    ],
  },
  {
    ...HOLDING_BASE,
    file: 'memberships',
    entityType: 'membership',
    naturalKey: null,
    idRepeats: false,
    guide: { cs: 'Členství zákazníků.', en: "Customers' memberships." },
    columns: [
      idColumn(),
      productColumn(),
      customerColumn(),
      required('valid_from', DATE, 'Platí od.', 'Valid from.'),
      required('valid_until', DATE, 'Platí do.', 'Valid until.'),
    ],
  },
  {
    ...HOLDING_BASE,
    file: 'gift_vouchers',
    entityType: 'gift_voucher',
    naturalKey: ['code'],
    idRepeats: false,
    guide: {
      cs: 'Dárkové poukazy. Kód je tajný, u nás zůstane jen jeho otisk a poslední čtyři znaky. Bez mezer a pomlček musí mít aspoň 6 znaků; kratší než 16 se přenese s upozorněním.',
      en: 'Gift vouchers. The code is secret: we keep only its hash and last four characters. Without spaces and dashes it needs at least 6 characters; one shorter than 16 moves with a warning.',
    },
    columns: [
      idColumn(),
      productColumn(),
      required('code', ID, 'Kód poukazu.', 'The voucher code.'),
      required('face_value', MONEY, 'Hodnota poukazu.', 'Face value.'),
      required('remaining_value', MONEY, 'Zbývající hodnota.', 'Remaining value.'),
      currencyColumn(),
      optional('valid_until', DATE, 'Platí do.', 'Valid until.'),
    ],
  },
]
