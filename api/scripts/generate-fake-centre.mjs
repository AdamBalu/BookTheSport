// `node scripts/generate-fake-centre.mjs`: writes test/fixtures/import/fake-centre/ (data-migration design §17.1).
// Everything is invented: the centre, the people, the layout of its old system. The canonical rows are the model and the
// messy source is derived from them, so `adapt.e2e-spec` compares adapt's output with what was meant, not with itself.
// Seeded, so a re-run changes nothing but the timestamps inside the XLSX.
import ExcelJS from 'exceljs'
import iconv from 'iconv-lite'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../test/fixtures/import/fake-centre')
const WORKBOOK = 'evidence.xlsx'
const CUTOVER = '2030-03-23T22:00'
const CUSTOMER_COUNT = 300
const PAST_BOOKINGS = 2700
const FUTURE_BOOKINGS = 300

// mulberry32: the fixture must not change between runs.
let seed = 20300323
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const pick = (list) => list[Math.floor(random() * list.length)]
const between = (min, max) => min + Math.floor(random() * (max - min + 1))
const pad = (value, length = 2) => String(value).padStart(length, '0')

const FIRST_NAMES = [
  ['Adéla', 'f'],
  ['Božena', 'f'],
  ['Dagmar', 'f'],
  ['Eliška', 'f'],
  ['Jiřina', 'f'],
  ['Kateřina', 'f'],
  ['Lucie', 'f'],
  ['Růžena', 'f'],
  ['Šárka', 'f'],
  ['Žaneta', 'f'],
  ['Čeněk', 'm'],
  ['Dušan', 'm'],
  ['Jiří', 'm'],
  ['Luboš', 'm'],
  ['Matěj', 'm'],
  ['Ondřej', 'm'],
  ['Radim', 'm'],
  ['Šimon', 'm'],
  ['Tomáš', 'm'],
  ['Vít', 'm'],
]
// Plainly made up, so a person is never mistaken for a real one and a canary finds a name without false hits.
const LAST_NAMES = [
  ['Testovský', 'Testovská'],
  ['Vzorný', 'Vzorná'],
  ['Ukázkový', 'Ukázková'],
  ['Příkladný', 'Příkladná'],
  ['Zkušební', 'Zkušební'],
  ['Modelový', 'Modelová'],
  ['Pokusný', 'Pokusná'],
  ['Cvičný', 'Cvičná'],
  ['Smyšlený', 'Smyšlená'],
  ['Fiktivní', 'Fiktivní'],
  ['Vymyšlený', 'Vymyšlená'],
  ['Nanečistý', 'Nanečistá'],
]

const fold = (text) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const phoneOf = (index) => {
  const digits = pad(index, 3)
  return pick([`+420700000${digits}`, `+420 700 000 ${digits}`, `700 000 ${digits}`, `00420700000${digits}`])
}

// ---- The source's layout: its names, its value words. Invented here; no product's export looks like this on purpose. --

const STATUS_MAP = {
  Odehráno: 'played',
  Budoucí: 'upcoming',
  Zrušeno: 'cancelled',
  'Nedostavil se': 'no_show',
  'Čeká na platbu': 'on_hold',
  // Deliberate: a word the old system has, mapped to a value the format refuses, so `check` can say STATUS_UNKNOWN.
  Archiv: 'archiv',
}
const YES_NO = { Ano: 'true', Ne: 'false', Možná: 'maybe' }
const LANGUAGE = { Česky: 'cs', Anglicky: 'en', Německy: 'de' }

const c = (name, header, kind = 's', extra = {}) => ({ name, header, kind, ...extra })
const money = (name, header) => c(name, header, 'm')
const num = (name, header) => c(name, header, 'n')
const date = (name, header) => c(name, header, 'd')
const instant = (name, header) => c(name, header, 'i')
const instantText = (name, header) => c(name, header, 'it')
const time = (name, header) => c(name, header, 't')
const mapped = (name, header, map) => c(name, header, 's', { map })
const fixed = (name, value) => ({ name, value })
const csvIn = (file) => ({ file, encoding: 'windows-1250', delimiter: ';' })
const sheetIn = (sheet) => ({ file: WORKBOOK, sheet })

const SPEC = [
  {
    target: 'centre_settings',
    source: sheetIn('Nastavení'),
    columns: [
      num('hold_minutes', 'Držení rezervace (min)'),
      num('late_cancel_limit_count', 'Pozdních storen'),
      num('late_cancel_period_days', 'Za období (dny)'),
      money('late_cancel_deposit', 'Záloha po stornech'),
      num('max_courts_at_once', 'Kurtů najednou'),
      mapped('check_in_mode', 'Odbavení', { Podle: 'when_needed', Vypnuto: 'off', Všichni: 'everyone' }),
      num('reminder_lead_hours', 'Připomínka (h)'),
      num('anonymise_after_months', 'Anonymizace (měsíce)'),
    ],
  },
  {
    target: 'company',
    source: sheetIn('Společnost'),
    columns: [
      c('legal_name', 'Obchodní jméno'),
      c('ico', 'IČ'),
      c('dic', 'DIČ'),
      c('address_line_1', 'Ulice'),
      c('address_line_2', 'Město'),
      fixed('country', 'CZ'),
      mapped('vat_payer', 'Plátce DPH', YES_NO),
    ],
  },
  {
    target: 'number_series',
    source: sheetIn('Číselné řady'),
    columns: [
      mapped('kind', 'Řada', { Účtenka: 'receipt', Faktura: 'invoice', Dobropis: 'credit_note' }),
      c('pattern', 'Maska'),
      num('year', 'Rok'),
      num('start_number', 'Další číslo'),
    ],
  },
  {
    target: 'activities',
    source: sheetIn('Sporty'),
    columns: [
      c('id', 'Kód sportu'),
      c('name', 'Sport'),
      num('sort_order', 'Pořadí'),
      num('slot_minutes', 'Krok (min)'),
      num('min_minutes', 'Nejméně (min)'),
      num('max_minutes', 'Nejvíce (min)'),
      c('offered_minutes', 'Nabízené délky'),
      num('horizon_days', 'Dopředu (dny)'),
      mapped('pay_later_allowed', 'Platba později', YES_NO),
    ],
  },
  {
    target: 'resources',
    source: sheetIn('Kurty'),
    columns: [
      c('id', 'Kód kurtu'),
      c('name', 'Kurt'),
      c('activity_id', 'Sport'),
      num('sort_order', 'Pořadí'),
      mapped('surface', 'Povrch', {
        Antuka: 'clay',
        Koberec: 'carpet',
        Beton: 'concrete',
        Tvrdý: 'hard',
        Tráva: 'artificial_grass',
        Dřevo: 'wood',
      }),
      mapped('indoor', 'Hala', YES_NO),
      mapped('floodlights', 'Světla', YES_NO),
    ],
  },
  {
    target: 'add_ons',
    source: sheetIn('Doplňky'),
    columns: [
      c('id', 'Kód'),
      c('activity_id', 'Sport'),
      c('name', 'Doplněk'),
      money('price', 'Cena'),
      fixed('currency', 'CZK'),
      mapped('unit', 'Účtování', { 'Za rezervaci': 'per_booking', 'Za hodinu': 'per_hour' }),
      mapped('online_enabled', 'Online', YES_NO),
      num('sort_order', 'Pořadí'),
      num('vat_bp', 'DPH (setiny %)'),
    ],
  },
  {
    target: 'opening_hours',
    source: sheetIn('Provozní doba'),
    columns: [
      c('id', 'Kód'),
      c('resource_id', 'Kurt'),
      date('valid_from', 'Platí od'),
      num('weekday', 'Den v týdnu'),
      time('opens_at', 'Otevřeno od'),
      time('closes_at', 'Otevřeno do'),
    ],
  },
  {
    target: 'opening_exceptions',
    source: sheetIn('Výjimky'),
    columns: [
      c('id', 'Kód'),
      c('resource_id', 'Kurt'),
      mapped('kind', 'Druh', { Svátek: 'public_holiday', Zavřeno: 'closed_day', 'Jiné hodiny': 'changed_hours' }),
      date('date_from', 'Od'),
      date('date_to', 'Do'),
      time('opens_at', 'Otevřeno od'),
      time('closes_at', 'Otevřeno do'),
      c('reason', 'Důvod'),
    ],
  },
  {
    target: 'closures',
    source: sheetIn('Uzavírky'),
    columns: [
      c('id', 'Kód'),
      c('resource_id', 'Kurt'),
      instant('starts_at', 'Od'),
      instant('ends_at', 'Do'),
      mapped('reason_kind', 'Druh', { Oprava: 'repair', Turnaj: 'tournament', Jiné: 'other' }),
      c('reason', 'Důvod'),
    ],
  },
  {
    target: 'customer_groups',
    source: sheetIn('Skupiny'),
    columns: [
      c('id', 'Kód'),
      c('name', 'Skupina'),
      num('sort_order', 'Pořadí'),
      mapped('join_rule', 'Přijetí', {
        Sama: 'automatic',
        Ručně: 'manual',
        'Na recepci': 'desk_verified',
        Členství: 'membership',
      }),
      mapped('validity_kind', 'Platnost', { Trvale: 'permanent', Ročně: 'yearly', 'Do data': 'until_date' }),
      date('valid_until_date', 'Platí do'),
      num('valid_until_month_day', 'Den v roce'),
    ],
  },
  {
    target: 'price_lists',
    source: sheetIn('Ceník'),
    columns: [
      c('id', 'Kód'),
      c('activity_id', 'Sport'),
      c('name', 'Ceník'),
      date('valid_from', 'Platí od'),
      date('valid_to', 'Platí do'),
      mapped('unit', 'Za', { Hodina: 'per_hour', Blok: 'per_slot' }),
      num('vat_bp', 'DPH (setiny %)'),
      mapped('line_kind', 'Řádek', { Cena: 'price', Příplatek: 'surcharge' }),
      c('weekdays', 'Dny'),
      time('from_time', 'Od'),
      time('to_time', 'Do'),
      c('group_id', 'Skupina'),
      money('amount', 'Částka'),
      fixed('currency', 'CZK'),
      c('surcharge_name', 'Příplatek'),
      mapped('surcharge_unit', 'Příplatek za', { Rezervace: 'per_booking', Hodina: 'per_hour' }),
    ],
  },
  {
    target: 'benefit_providers',
    source: sheetIn('Benefity'),
    columns: [
      c('id', 'Kód'),
      c('name', 'Karta'),
      c('mark', 'Značka'),
      c('activity_id', 'Sport'),
      num('minutes_per_card', 'Minut na kartu'),
    ],
  },
  {
    target: 'products',
    source: sheetIn('Produkty'),
    columns: [
      c('id', 'Kód'),
      mapped('kind', 'Druh', { Permanentka: 'pass', Členství: 'membership', Poukaz: 'gift_voucher' }),
      c('name', 'Název'),
      money('price', 'Cena'),
      fixed('currency', 'CZK'),
      num('vat_bp', 'DPH (setiny %)'),
      num('validity_months', 'Platnost (měsíce)'),
      num('period_months', 'Délka členství (měsíce)'),
      c('group_id', 'Skupina'),
      c('activity_id', 'Sport'),
      num('uses', 'Vstupů'),
      num('minutes_per_use', 'Minut na vstup'),
    ],
  },
  {
    target: 'discount_codes',
    source: sheetIn('Slevové kódy'),
    columns: [
      c('id', 'Kód záznamu'),
      c('code', 'Slevový kód'),
      num('percent_bp', 'Sleva (setiny %)'),
      date('valid_from', 'Od'),
      date('valid_to', 'Do'),
      num('uses_remaining', 'Zbývá použití'),
    ],
  },
  {
    target: 'customers',
    source: csvIn('zakaznici.csv'),
    // Columns no profile maps: this is what must never leave `adapt`.
    extraColumns: [
      { header: 'Heslo (hash)', cell: (row, index) => `fake-hash-${pad(index, 6)}` },
      { header: 'Platební token', cell: (row, index) => `fake-card-token-${pad(index, 6)}` },
    ],
    columns: [
      c('id', 'Číslo klienta'),
      c('first_name', 'Jméno'),
      c('last_name', 'Příjmení'),
      c('email', 'E-mail'),
      c('phone', 'Telefon'),
      mapped('language', 'Jazyk', LANGUAGE),
      c('customer_number', 'Karta č.'),
      date('date_of_birth', 'Narozen(a)'),
      instant('created_at', 'Založeno'),
      instant('last_visit_at', 'Poslední návštěva'),
      instant('blocked_at', 'Blokace od'),
      c('block_reason', 'Důvod blokace'),
      instant('anonymised_at', 'Anonymizováno'),
    ],
  },
  {
    target: 'consents',
    source: csvIn('souhlasy.csv'),
    columns: [
      c('customer_id', 'Klient'),
      mapped('kind', 'Souhlas', { Podmínky: 'terms', Ochrana: 'privacy', Marketing: 'marketing' }),
      mapped('granted', 'Dán', YES_NO),
      instant('given_at', 'Kdy'),
    ],
  },
  {
    target: 'customer_notes',
    source: csvIn('poznamky.csv'),
    columns: [c('id', 'Kód'), c('customer_id', 'Klient'), c('text', 'Poznámka'), instant('created_at', 'Kdy')],
  },
  {
    target: 'group_memberships',
    source: csvIn('clenstvi_ve_skupinach.csv'),
    columns: [
      c('customer_id', 'Klient'),
      c('group_id', 'Skupina'),
      date('valid_from', 'Od'),
      date('valid_until', 'Do'),
    ],
  },
  {
    target: 'passes',
    source: csvIn('permanentky.csv'),
    columns: [
      c('id', 'Kód'),
      c('product_id', 'Produkt'),
      c('customer_id', 'Klient'),
      c('activity_id', 'Sport'),
      date('valid_from', 'Od'),
      date('valid_until', 'Do'),
      c('uses_total', 'Vstupů'),
      c('uses_remaining', 'Zbývá'),
      c('minutes_per_use', 'Minut na vstup'),
      money('value_per_use', 'Hodnota vstupu'),
    ],
  },
  {
    target: 'memberships',
    source: csvIn('clenstvi.csv'),
    columns: [
      c('id', 'Kód'),
      c('product_id', 'Produkt'),
      c('customer_id', 'Klient'),
      date('valid_from', 'Od'),
      date('valid_until', 'Do'),
    ],
  },
  {
    target: 'gift_vouchers',
    source: csvIn('poukazy.csv'),
    columns: [
      c('id', 'Kód'),
      c('product_id', 'Produkt'),
      c('code', 'Číslo poukazu'),
      money('face_value', 'Hodnota'),
      money('remaining_value', 'Zbývá'),
      date('valid_until', 'Platí do'),
    ],
  },
  {
    target: 'bookings',
    source: sheetIn('Rezervace'),
    columns: [
      c('id', 'Rezervace'),
      c('order_id', 'Objednávka'),
      c('customer_id', 'Klient'),
      c('resource_id', 'Kurt'),
      c('activity_id', 'Sport'),
      instant('starts_at', 'Začátek'),
      instant('ends_at', 'Konec'),
      mapped('status', 'Stav', STATUS_MAP),
      mapped('channel', 'Odkud', { Web: 'online', Recepce: 'desk' }),
      money('amount', 'Cena'),
      money('paid_amount', 'Zaplaceno'),
      c('currency', 'Měna'),
      num('vat_bp', 'DPH (setiny %)'),
      c('label', 'Popis'),
      instantText('created_at', 'Vytvořeno'),
      c('benefit_provider_id', 'Karta'),
      num('benefit_cards', 'Karet'),
      num('benefit_cards_used', 'Použito karet'),
    ],
  },
  {
    target: 'visits',
    source: sheetIn('Návštěvy'),
    columns: [
      c('id', 'Kód'),
      c('customer_id', 'Klient'),
      c('booking_id', 'Rezervace'),
      date('day', 'Den'),
      instant('checked_in_at', 'Příchod'),
    ],
  },
  {
    target: 'debts',
    source: csvIn('dluhy.csv'),
    columns: [
      c('id', 'Kód'),
      c('customer_id', 'Klient'),
      c('booking_id', 'Rezervace'),
      money('amount', 'Dluh'),
      fixed('currency', 'CZK'),
      instant('due_at', 'Splatnost'),
      mapped('kind', 'Druh', { Rezervace: 'charge', Poplatek: 'fee' }),
      c('label', 'Popis'),
    ],
  },
  {
    target: 'credit_balances',
    source: csvIn('kredity.csv'),
    columns: [c('customer_id', 'Klient'), money('balance', 'Zůstatek'), date('as_of', 'Ke dni')],
  },
  {
    target: 'past_payments',
    source: csvIn('platby.csv'),
    columns: [
      c('id', 'Kód'),
      c('customer_id', 'Klient'),
      c('order_id', 'Objednávka'),
      c('booking_id', 'Rezervace'),
      c('paid_at', 'Zaplaceno'),
      money('amount', 'Částka'),
      fixed('currency', 'CZK'),
      c('method_label', 'Jak'),
      c('reference', 'Doklad'),
    ],
  },
  {
    target: 'billing_documents',
    source: csvIn('doklady.csv'),
    columns: [
      c('id', 'Kód'),
      c('number', 'Číslo dokladu'),
      mapped('kind', 'Druh', { Účtenka: 'receipt', Faktura: 'invoice', Dobropis: 'credit_note' }),
      c('customer_id', 'Klient'),
      c('order_id', 'Objednávka'),
      money('total', 'Celkem'),
      fixed('currency', 'CZK'),
      instant('issued_at', 'Vystaveno'),
      c('pdf_file', 'Soubor'),
    ],
  },
]

// ---- The model: canonical rows, per target. ----

const model = Object.fromEntries(SPEC.map((entry) => [entry.target, []]))
const defects = []
const cases = []

/** A row carrying one deliberate problem. `layer`: who finds it. See the legend written into defects.md. */
const addDefect = (target, row, code, severity, layer, column, note) => {
  model[target].push(row)
  defects.push({ target, row, code, severity, layer, column, note })
  return row
}
const addCase = (name, target, row, note) => {
  cases.push({ name, target, id: row.id ?? row.customer_id, note })
}

const config = () => {
  model.centre_settings.push({
    hold_minutes: '15',
    late_cancel_limit_count: '3',
    late_cancel_period_days: '30',
    late_cancel_deposit: '100.00',
    max_courts_at_once: '4',
    check_in_mode: 'when_needed',
    reminder_lead_hours: '24',
    anonymise_after_months: '36',
  })
  model.company.push({
    legal_name: 'Sportovní areál Testov s.r.o.',
    ico: '00000019',
    dic: 'CZ00000019',
    address_line_1: 'Vzorová 1',
    address_line_2: '000 00 Testov',
    vat_payer: 'true',
  })
  for (const [kind, pattern] of [
    ['receipt', 'U{YYYY}{NNNNN}'],
    ['invoice', 'F{YYYY}{NNNNN}'],
    ['credit_note', 'D{YYYY}{NNNNN}'],
  ]) {
    model.number_series.push({ kind, pattern, year: '2030', start_number: '812' })
  }
  model.activities.push(
    {
      id: 'TENIS',
      name: 'Tenis',
      sort_order: '1',
      slot_minutes: '30',
      min_minutes: '60',
      max_minutes: '180',
      offered_minutes: '60;90;120',
      horizon_days: '30',
      pay_later_allowed: 'true',
    },
    {
      id: 'SQUASH',
      name: 'Squash',
      sort_order: '2',
      slot_minutes: '30',
      min_minutes: '30',
      max_minutes: '120',
      offered_minutes: '30;60',
      horizon_days: '14',
      pay_later_allowed: 'false',
    },
    {
      id: 'BADMINTON',
      name: 'Badminton',
      sort_order: '3',
      slot_minutes: '60',
      min_minutes: '60',
      max_minutes: '120',
      offered_minutes: '60;120',
      horizon_days: '14',
      pay_later_allowed: 'false',
    },
  )
  const court = (id, name, activity, order, surface, indoor, floodlights) =>
    model.resources.push({
      id,
      name,
      activity_id: activity,
      sort_order: String(order),
      surface,
      indoor,
      floodlights,
    })
  for (let i = 1; i <= 6; i += 1) {
    court(`KURT-${i}`, `Kurt ${i}`, 'TENIS', i, i <= 4 ? 'clay' : 'hard', i <= 4 ? 'false' : 'true', 'true')
  }
  court('SQ-1', 'Squash 1', 'SQUASH', 7, 'wood', 'true', 'true')
  court('SQ-2', 'Squash 2', 'SQUASH', 8, 'wood', 'true', 'true')
  // One court, two activities: one id on two rows.
  court('HALA-1', 'Hala', 'BADMINTON', 9, 'wood', 'true', 'true')
  court('HALA-1', 'Hala', 'TENIS', 9, 'wood', 'true', 'true')
  court('KURT-9', 'Kurt 9 (zrušený)', 'TENIS', 10, 'clay', 'false', 'false')
  addCase('A court with two activities', 'resources', { id: 'HALA-1' }, 'One id on two rows.')
  addCase('A retired court', 'resources', { id: 'KURT-9' }, 'Only history bookings name it; it stays archived.')

  model.add_ons.push(
    {
      id: 'AO-1',
      activity_id: 'TENIS',
      name: 'Půjčení rakety',
      price: '80.00',
      unit: 'per_booking',
      online_enabled: 'true',
      sort_order: '1',
      vat_bp: '2100',
    },
    {
      id: 'AO-2',
      activity_id: 'SQUASH',
      name: 'Půjčení míčku',
      price: '20.50',
      unit: 'per_booking',
      online_enabled: 'false',
      sort_order: '2',
      vat_bp: '2100',
    },
    {
      id: 'AO-3',
      activity_id: 'TENIS',
      name: 'Osvětlení',
      price: '120.00',
      unit: 'per_hour',
      online_enabled: 'true',
      sort_order: '3',
      vat_bp: '2100',
    },
  )
  for (let weekday = 1; weekday <= 7; weekday += 1) {
    model.opening_hours.push({
      id: 'OH-CENTRE',
      valid_from: '2029-01-01',
      weekday: String(weekday),
      opens_at: '07:00',
      closes_at: weekday <= 5 ? '22:00' : '20:00',
    })
  }
  model.opening_hours.push({
    id: 'OH-KURT-5',
    resource_id: 'KURT-5',
    valid_from: '2029-01-01',
    weekday: '1',
    opens_at: '08:30',
    closes_at: '24:00',
  })
  addDefect(
    'opening_hours',
    { id: 'OH-BAD-1', valid_from: '2029-01-01', weekday: '2', opens_at: '25:00', closes_at: '26:00' },
    'TIME_INVALID',
    'skip',
    'format',
    'opens_at',
    'An hour the clock does not have.',
  )
  defects.push({
    target: 'opening_hours',
    row: model.opening_hours.at(-1),
    code: 'TIME_INVALID',
    severity: 'skip',
    layer: 'format',
    column: 'closes_at',
    note: 'The same row: both times are unreadable.',
  })
  addDefect(
    'opening_hours',
    { id: 'OH-BAD-2', valid_from: '2029-01-01', weekday: '8', opens_at: '07:00', closes_at: '20:00' },
    'INT_OUT_OF_RANGE',
    'skip',
    'format',
    'weekday',
    'A week has seven days.',
  )
  model.opening_exceptions.push(
    {
      id: 'OE-1',
      kind: 'public_holiday',
      date_from: '2030-04-22',
      date_to: '2030-04-22',
      reason: 'Velikonoční pondělí',
    },
    {
      id: 'OE-2',
      resource_id: 'KURT-1',
      kind: 'changed_hours',
      date_from: '2030-04-06',
      date_to: '2030-04-07',
      opens_at: '09:00',
      closes_at: '17:00',
      reason: 'Oblastní přebor',
    },
  )
  model.closures.push(
    {
      id: 'CL-1',
      resource_id: 'KURT-3',
      starts_at: '2030-05-10T07:00',
      ends_at: '2030-05-11T22:00',
      reason_kind: 'repair',
      reason: 'Oprava sítě; nová lajna',
    },
    {
      id: 'CL-2',
      resource_id: 'SQ-1',
      starts_at: '2030-05-03T16:00',
      ends_at: '2030-05-03T20:00',
      reason_kind: 'tournament',
      reason: 'Klubový "žebříček"',
    },
  )
  model.customer_groups.push(
    { id: 'G-CLEN', name: 'Členové klubu', sort_order: '1', join_rule: 'manual', validity_kind: 'permanent' },
    { id: 'G-ROCNI', name: 'Roční členové', sort_order: '4', join_rule: 'membership', validity_kind: 'permanent' },
    {
      id: 'G-STUDENT',
      name: 'Studenti',
      sort_order: '2',
      join_rule: 'desk_verified',
      validity_kind: 'yearly',
      valid_until_month_day: '930',
    },
    { id: 'G-SENIOR', name: 'Senioři', sort_order: '3', join_rule: 'desk_verified', validity_kind: 'permanent' },
    {
      id: 'G-ARCHIV',
      name: 'Oddíl 2019 (ukončeno)',
      sort_order: '4',
      join_rule: 'manual',
      validity_kind: 'until_date',
      valid_until_date: '2019-12-31',
    },
  )
  addCase('An archived group', 'customer_groups', { id: 'G-ARCHIV' }, 'Every membership has ended.')
  const priceRow = (id, activity, name, kind, extra) => ({
    id,
    activity_id: activity,
    name,
    valid_from: '2030-01-01',
    unit: 'per_hour',
    vat_bp: '2100',
    line_kind: kind,
    from_time: '07:00',
    to_time: '22:00',
    ...extra,
  })
  model.price_lists.push(
    priceRow('PL-TENIS', 'TENIS', 'Tenis 2030', 'price', { weekdays: '1;2;3;4;5', amount: '320.00' }),
    priceRow('PL-TENIS', 'TENIS', 'Tenis 2030', 'price', { weekdays: '6;7', amount: '280.00' }),
    priceRow('PL-TENIS', 'TENIS', 'Tenis 2030', 'price', {
      weekdays: '1;2;3;4;5',
      group_id: 'G-CLEN',
      amount: '260.50',
    }),
    priceRow('PL-TENIS', 'TENIS', 'Tenis 2030', 'surcharge', {
      amount: '60.00',
      surcharge_name: 'Osvětlení',
      surcharge_unit: 'per_hour',
    }),
    priceRow('PL-SQUASH', 'SQUASH', 'Squash 2030', 'price', { weekdays: '1;2;3;4;5;6;7', amount: '240.00' }),
    priceRow('PL-BADM', 'BADMINTON', 'Badminton 2030', 'price', { weekdays: '1;2;3;4;5;6;7', amount: '300.00' }),
  )
  for (const activity of ['TENIS', 'SQUASH']) {
    model.benefit_providers.push({
      id: 'BEN-A',
      name: 'Benefit Testov',
      mark: 'BT',
      activity_id: activity,
      minutes_per_card: '60',
    })
  }
  const pass10 = {
    id: 'PR-10',
    kind: 'pass',
    name: 'Permanentka 10 vstupů',
    price: '2600.00',
    vat_bp: '2100',
    validity_months: '12',
    uses: '10',
    minutes_per_use: '60',
  }
  model.products.push(
    { ...pass10, activity_id: 'TENIS' },
    { ...pass10, activity_id: 'SQUASH' },
    {
      id: 'PR-CLEN',
      kind: 'membership',
      name: 'Členství na rok',
      price: '1500.00',
      vat_bp: '2100',
      period_months: '12',
      group_id: 'G-ROCNI',
    },
    { id: 'PR-POUKAZ', kind: 'gift_voucher', name: 'Dárkový poukaz', price: '1000.00', vat_bp: '0' },
  )
  model.discount_codes.push({
    id: 'DC-1',
    code: 'FAKE-JARO-2030',
    percent_bp: '1000',
    valid_from: '2030-03-01',
    valid_to: '2030-05-31',
    uses_remaining: '40',
  })
  addDefect(
    'discount_codes',
    { id: 'DC-2', code: 'FAKE-KLUB', percent_bp: '500', uses_remaining: '12' },
    'DISCOUNT_CODE_SHORT',
    'warning',
    'check',
    'code',
    'Shorter than what we generate: it loads as it is.',
  )
}

const fullName = (index) => {
  const [first, gender] = FIRST_NAMES[index % FIRST_NAMES.length]
  const last = pick(LAST_NAMES)[gender === 'f' ? 1 : 0]
  return { first_name: first, last_name: last }
}

const clean = []

const customer = (id, index, extra = {}) => {
  const name = fullName(index)
  const created = `20${pad(between(27, 28))}-${pad(between(1, 12))}-${pad(between(1, 28))}T${pad(between(8, 20))}:${pad(between(0, 59))}`
  const row = {
    id,
    ...name,
    email: `${fold(name.first_name)}.${fold(name.last_name)}.${index}@example.com`,
    phone: phoneOf(index),
    language: index % 11 === 0 ? 'en' : 'cs',
    customer_number: index % 9 === 0 ? '' : String(2000 + index),
    date_of_birth: index % 4 === 0 ? '' : `19${between(55, 99)}-${pad(between(1, 12))}-${pad(between(1, 28))}`,
    created_at: created,
    last_visit_at: `2030-0${between(1, 3)}-${pad(between(1, 20))}T${pad(between(8, 20))}:00`,
    ...extra,
  }
  return row
}

const people = () => {
  // Review focus 3: a blank number in the first chunk, a high imported one at the very end.
  const blankFirst = customer('K00001', 1, { customer_number: '' })
  model.customers.push(blankFirst)
  clean.push(blankFirst)
  addCase('A blank number before a high one', 'customers', blankFirst, 'Row 1. The high number is the last row.')
  for (let index = 2; index <= CUSTOMER_COUNT; index += 1) {
    const row = customer(`K${pad(index, 5)}`, index)
    model.customers.push(row)
    clean.push(row)
  }

  // Cases that load, adjusted or as they are.
  const family = [
    customer('K-RODINA-1', 301, { email: 'rodina.vzorna@example.com', last_visit_at: '2030-03-20T18:00' }),
    customer('K-RODINA-2', 302, { email: 'rodina.vzorna@example.com', last_visit_at: '2029-11-02T18:00' }),
  ]
  for (const row of family) {
    addDefect(
      'customers',
      row,
      'EMAIL_SHARED_DIFFERENT_NAMES',
      'warning',
      'check',
      'email',
      'A family mailbox. The first row has the latest visit and keeps it.',
    )
  }
  const twin = customer('K-DVOJCE-1', 303, { email: 'dvojce@example.com', phone: '+420700000303' })
  model.customers.push(twin, {
    ...twin,
    id: 'K-DVOJCE-2',
    phone: '',
    customer_number: '',
    last_visit_at: '2029-05-05T09:00',
  })
  addCase('The same person twice', 'customers', twin, 'K-DVOJCE-2: same e-mail and name, phone absent. One profile.')
  const sharedPhone = [
    customer('K-TELEFON-1', 304, { phone: '+420700000304' }),
    customer('K-TELEFON-2', 305, { phone: '+420700000304' }),
  ]
  model.customers.push(...sharedPhone)
  addCase('A shared phone', 'customers', sharedPhone[0], 'K-TELEFON-2 has the same phone; two people.')
  const erased = customer('K-SMAZANA', 306)
  addDefect(
    'customers',
    erased,
    'ROW_ERASED_HERE',
    'none',
    'live',
    null,
    'Erased here between two runs: erase the profile, re-run, and it stays erased.',
  )
  clean.push(erased)
  addDefect(
    'customers',
    customer('K-CISLO-OBSAZENO', 307, { customer_number: '100002' }),
    'CUSTOMER_NUMBER_TAKEN',
    'blocker',
    'live',
    'customer_number',
    'A different live profile must hold 100002.',
  )
  const everything = customer('K-VSE', 308, { customer_number: '4001' })
  model.customers.push(everything)
  addCase('Everything at once', 'customers', everything, 'Credit, pass, membership, debt and a future paid booking.')
  const formula = customer('=1+1', 309)
  model.customers.push(formula)
  addCase('A formula-like source id', 'customers', formula, 'Stays text in every CSV and in the report.')
  const injection = customer('K-ZNACKA', 310, { first_name: '<b>x</b>' })
  model.customers.push(injection)
  addCase('An injection-like name', 'customers', injection, 'Stored and shown as plain text (XC-19).')
  const oneWord = customer('K-JEDNOSLOVNE', 311, { first_name: '', last_name: 'Testovský' })
  model.customers.push(oneWord)
  addCase('A one-word name', 'customers', oneWord, 'Empty first name.')
  const anonymised = {
    id: 'K-ANONYM',
    created_at: '2027-02-02T10:00',
    anonymised_at: '2029-02-02T10:00',
  }
  model.customers.push(anonymised)
  addCase('Anonymised in the source', 'customers', anonymised, 'No name and no blocker.')
  const blocked = customer('K-BLOKACE', 312, {
    blocked_at: '2030-01-15T12:00',
    block_reason: 'Opakovaně nezaplacené rezervace',
  })
  model.customers.push(blocked)
  addCase('A blocked customer', 'customers', blocked, 'Needs manifest.actingStaffMemberId.')
  const noEmail = customer('K-BEZ-MAILU', 313, { email: '' })
  model.customers.push(noEmail)
  addCase('No e-mail', 'customers', noEmail, 'Cannot claim automatically.')
  const inactive = customer('K-NEAKTIVNI', 314, { last_visit_at: '2021-06-01T10:00', created_at: '2020-01-10T10:00' })
  model.customers.push(inactive)
  addCase('Long inactive', 'customers', inactive, 'The first night anonymises it; After go-live counts it.')

  addDefect(
    'customers',
    customer('K-BEZ-JMENA', 315, { first_name: '', last_name: '' }),
    'NAME_MISSING',
    'blocker',
    'check',
    'last_name',
    'No name and not anonymised.',
  )
  addDefect(
    'customers',
    customer('K-TELEFON-VADNY', 316, { phone: '123' }),
    'PHONE_INVALID',
    'warning',
    'check',
    'phone',
    'Loads with no phone.',
  )
  addDefect(
    'customers',
    customer('K-MAIL-VADNY', 317, { email: 'neni-to-mail' }),
    'EMAIL_INVALID',
    'warning',
    'check',
    'email',
    'Design §10.1: loads with no e-mail, with a warning.',
  )
  const numberTwin = customer('K-CISLO-DVAKRAT-1', 318, { customer_number: '7777' })
  addDefect(
    'customers',
    numberTwin,
    'CUSTOMER_NUMBER_REPEATED',
    'blocker',
    'check',
    'customer_number',
    'Design §10.2: a number twice in the file.',
  )
  addDefect(
    'customers',
    customer('K-CISLO-DVAKRAT-2', 319, { customer_number: '7777' }),
    'CUSTOMER_NUMBER_REPEATED',
    'blocker',
    'check',
    'customer_number',
    'The other row.',
  )
  addDefect(
    'customers',
    customer('K-ZNAK-VADNY', 320, { first_name: 'Jiří\u0001' }),
    'TEXT_INVALID',
    'blocker',
    'format',
    'first_name',
    'A control character.',
  )
  addDefect(
    'customers',
    customer('K-DLOUHY-DUVOD', 321, {
      blocked_at: '2030-01-15T12:00',
      block_reason: 'Dlouhý důvod. '.repeat(40).trim(),
    }),
    'TEXT_TOO_LONG',
    'blocker',
    'format',
    'block_reason',
    'Over 500 characters.',
  )
  addDefect(
    'customers',
    customer('K-DATUM-VADNE', 322, { date_of_birth: '1990-02-31' }),
    'DATE_INVALID',
    'blocker',
    'format',
    'date_of_birth',
    'A day the calendar does not have.',
  )
  addDefect(
    'customers',
    customer('K-CAS-VADNY', 323, { created_at: 'loni v létě' }),
    'INSTANT_INVALID',
    'blocker',
    'format',
    'created_at',
    'Not a time.',
  )
  addDefect(
    'customers',
    customer('K-JAZYK-VADNY', 324, { language: 'de' }),
    'VALUE_NOT_ALLOWED',
    'blocker',
    'format',
    'language',
    'The map turns the old word into a language the format has not got.',
  )
  // Last on purpose: review focus 3.
  const high = customer('K-VYSOKE-CISLO', 325, { customer_number: '100345' })
  model.customers.push(high)
  addCase('A number above 100001', 'customers', high, 'The last row; the sequence must move before row 1 loads.')

  // Consents, notes, group memberships.
  for (const row of clean.slice(0, 260)) {
    model.consents.push(
      { customer_id: row.id, kind: 'terms', granted: 'true', given_at: row.created_at },
      { customer_id: row.id, kind: 'privacy', granted: 'true', given_at: row.created_at },
    )
  }
  for (const row of clean.slice(0, 80)) {
    model.consents.push({
      customer_id: row.id,
      kind: 'marketing',
      granted: random() < 0.7 ? 'true' : 'false',
      given_at: row.created_at,
    })
  }
  addDefect(
    'consents',
    { customer_id: clean[100].id, kind: 'marketing', granted: 'true' },
    'CONSENT_WITHOUT_DATE',
    'warning',
    'check',
    'given_at',
    'Not moved; the customer stays without marketing consent.',
  )
  addDefect(
    'consents',
    { customer_id: clean[101].id, kind: 'marketing', granted: 'maybe', given_at: '2028-02-02T10:00' },
    'BOOL_INVALID',
    'skip',
    'format',
    'granted',
    'Neither yes nor no.',
  )
  addDefect(
    'consents',
    { customer_id: 'K-NENI', kind: 'terms', granted: 'true', given_at: '2028-02-02T10:00' },
    'CUSTOMER_UNKNOWN',
    'skip',
    'check',
    'customer_id',
    'Class S: skipped.',
  )
  for (let i = 1; i <= 12; i += 1) {
    model.customer_notes.push({
      id: `N-${i}`,
      customer_id: clean[i * 7].id,
      text: pick(['Preferuje ranní hodiny', 'Hraje s partnerem; volat předem', 'Vrací se po zranění, řekl "za měsíc"']),
      created_at: '2029-09-01T10:00',
    })
  }
  const longNote = { id: 'N-DLOUHA', customer_id: clean[3].id, text: 'Dlouhá poznámka. '.repeat(40).trim() }
  model.customer_notes.push(longNote)
  addCase('A note over 500 characters', 'customer_notes', longNote, 'Splits into parts, in order.')
  const multiline = { id: 'N-RADKY', customer_id: clean[4].id, text: 'První řádek\nDruhý řádek, s čárkou' }
  model.customer_notes.push(multiline)
  addCase('A note over two lines', 'customer_notes', multiline, 'Quoted in both CSVs.')
  addDefect(
    'customer_notes',
    { id: 'N-PRAZDNA', customer_id: clean[5].id },
    'VALUE_REQUIRED',
    'skip',
    'format',
    'text',
    'A note with no text.',
  )

  for (const [index, row] of clean.slice(0, 60).entries()) {
    model.group_memberships.push({
      customer_id: row.id,
      group_id: index % 3 === 0 ? 'G-CLEN' : index % 3 === 1 ? 'G-STUDENT' : 'G-SENIOR',
      valid_from: '2029-09-01',
    })
  }
  model.group_memberships.push({
    customer_id: clean[61].id,
    group_id: 'G-ARCHIV',
    valid_from: '2018-01-01',
    valid_until: '2019-12-31',
  })
  const overlapA = {
    customer_id: clean[62].id,
    group_id: 'G-CLEN',
    valid_from: '2029-01-01',
    valid_until: '2029-12-31',
  }
  addDefect(
    'group_memberships',
    overlapA,
    'MEMBERSHIP_OVERLAP',
    'warning',
    'check',
    'valid_from',
    'Design §7.6: the longer of two overlapping periods wins.',
  )
  addDefect(
    'group_memberships',
    { customer_id: clean[62].id, group_id: 'G-CLEN', valid_from: '2029-06-01', valid_until: '2029-08-31' },
    'MEMBERSHIP_OVERLAP',
    'warning',
    'check',
    'valid_from',
    'The shorter period.',
  )
  addDefect(
    'group_memberships',
    { customer_id: 'K-NENI', group_id: 'G-CLEN', valid_from: '2029-06-01' },
    'CUSTOMER_UNKNOWN',
    'blocker',
    'check',
    'customer_id',
    'Class M: blocks.',
  )
}

const holdings = () => {
  const pass = (id, customerId, activity, extra = {}) =>
    model.passes.push({
      id,
      product_id: 'PR-10',
      customer_id: customerId,
      activity_id: activity,
      valid_from: '2029-10-01',
      valid_until: '2030-09-30',
      uses_total: '10',
      uses_remaining: String(between(1, 9)),
      minutes_per_use: '60',
      ...extra,
    })
  // Half of them with a value, as a pass the old system put a price per entry on: the other half posts nothing (passes design §9.5).
  for (let i = 1; i <= 25; i += 1) {
    pass(`PS-${i}`, clean[i * 3].id, 'TENIS', i % 2 === 0 ? { value_per_use: '260.00' } : {})
  }
  pass('PS-DVA-SPORTY', clean[90].id, 'TENIS', { uses_remaining: '4', value_per_use: '130.00' })
  pass('PS-DVA-SPORTY', clean[90].id, 'SQUASH', { uses_remaining: '4', value_per_use: '130.00' })
  addCase('A pass over two activities', 'passes', { id: 'PS-DVA-SPORTY' }, 'One id on two rows.')
  pass('PS-VSE', 'K-VSE', 'TENIS', { uses_remaining: '6' })
  addDefect(
    'passes',
    {
      id: 'PS-MOC',
      product_id: 'PR-10',
      customer_id: clean[91].id,
      activity_id: 'TENIS',
      valid_from: '2029-10-01',
      uses_total: '10',
      uses_remaining: '12',
    },
    'PASS_REMAINING_ABOVE_TOTAL',
    'blocker',
    'check',
    'uses_remaining',
    'More left than it ever held.',
  )
  addDefect(
    'passes',
    {
      id: 'PS-SLOVY',
      product_id: 'PR-10',
      customer_id: clean[92].id,
      activity_id: 'TENIS',
      valid_from: '2029-10-01',
      uses_remaining: 'dvě',
    },
    'INT_INVALID',
    'blocker',
    'format',
    'uses_remaining',
    'A word, not a number.',
  )
  addDefect(
    'passes',
    {
      id: 'PS-NULA',
      product_id: 'PR-10',
      customer_id: clean[93].id,
      activity_id: 'TENIS',
      valid_from: '2029-10-01',
      uses_total: '0',
      uses_remaining: '0',
    },
    'INT_OUT_OF_RANGE',
    'blocker',
    'format',
    'uses_total',
    'A pass of no entries.',
  )
  addDefect(
    'passes',
    {
      id: 'PS-JINY-PRODUKT',
      product_id: 'PR-CLEN',
      customer_id: clean[94].id,
      activity_id: 'TENIS',
      valid_from: '2029-10-01',
      uses_remaining: '3',
    },
    'HOLDING_PRODUCT_KIND',
    'blocker',
    'check',
    'product_id',
    'A pass on a membership product.',
  )
  for (let i = 1; i <= 15; i += 1) {
    model.memberships.push({
      id: `M-${i}`,
      product_id: 'PR-CLEN',
      customer_id: clean[i * 5].id,
      valid_from: '2029-09-01',
      valid_until: '2030-08-31',
    })
  }
  model.memberships.push({
    id: 'M-VSE',
    product_id: 'PR-CLEN',
    customer_id: 'K-VSE',
    valid_from: '2029-09-01',
    valid_until: '2030-08-31',
  })
  addDefect(
    'memberships',
    {
      id: 'M-PREKRYV',
      product_id: 'PR-CLEN',
      customer_id: clean[5].id,
      valid_from: '2030-01-01',
      valid_until: '2030-12-31',
    },
    'MEMBERSHIP_GROUP_HELD',
    'warning',
    'check',
    'valid_from',
    'M-1 holds the group on these days: the membership loads, with no second group row.',
  )
  for (const [id, code] of [
    ['V-DVOJ-1', 'FAKE-DVOJ-0001-ABCD'],
    ['V-DVOJ-2', 'fake dvoj 0001 abcd'],
  ]) {
    addDefect(
      'gift_vouchers',
      { id, product_id: 'PR-POUKAZ', code, face_value: '500.00', remaining_value: '500.00' },
      'VOUCHER_CODE_REPEATED',
      'blocker',
      'check',
      'code',
      'One code, as the gate hashes it, on two vouchers.',
    )
  }
  for (let i = 1; i <= 10; i += 1) {
    const face = pick(['500.00', '1000.00', '2000.00'])
    model.gift_vouchers.push({
      id: `V-${i}`,
      product_id: 'PR-POUKAZ',
      code: `FAKE-POUKAZ-${pad(i, 4)}-${between(1000, 9999)}`,
      face_value: face,
      remaining_value: i % 2 === 0 ? face : '250.00',
      valid_until: '2030-12-31',
    })
  }
}

const COURTS = {
  TENIS: ['KURT-1', 'KURT-2', 'KURT-3', 'KURT-4', 'KURT-5', 'KURT-6', 'HALA-1'],
  SQUASH: ['SQ-1', 'SQ-2'],
  BADMINTON: ['HALA-1'],
}

const dayAfter = (start, days) => new Date(Date.UTC(start[0], start[1] - 1, start[2] + days))
const isoDay = (day) => `${day.getUTCFullYear()}-${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`

// Skips the two days whose night has a missing or repeated hour: the DST cases are their own rows.
const takenSlots = new Set()
const freeSlot = (activity, start, days) => {
  for (;;) {
    const resource = pick(COURTS[activity])
    const day = isoDay(dayAfter(start, between(0, days)))
    const hour = between(8, 20)
    const key = `${resource}|${day}|${hour}`
    if (!takenSlots.has(key)) {
      takenSlots.add(key)
      return { resource, day, hour }
    }
  }
}

const amountFor = () => pick(['240', '260.5', '280', '300', '320', '187.5', '640'])

const bookingBase = (id, customerId, activity, slot) => ({
  id,
  customer_id: customerId,
  resource_id: slot.resource,
  activity_id: activity,
  starts_at: `${slot.day}T${pad(slot.hour)}:00`,
  ends_at: `${slot.day}T${pad(slot.hour + 1)}:00`,
  channel: random() < 0.6 ? 'online' : 'desk',
  amount: amountFor(),
  currency: 'CZK',
  vat_bp: random() < 0.9 ? '2100' : '',
  label: pick(['Tenis, kurt', 'Hodina', 'Rezervace kurtu', 'Trénink, "áčko"', '']),
  created_at: `${slot.day}T07:15`,
})

const ACTIVITY_WEIGHT = ['TENIS', 'TENIS', 'TENIS', 'SQUASH', 'BADMINTON']

const bookings = () => {
  const rows = []
  const bookable = clean.filter((row) => row.id !== 'K-SMAZANA')
  for (let i = 1; i <= PAST_BOOKINGS; i += 1) {
    const activity = pick(ACTIVITY_WEIGHT)
    const slot = freeSlot(activity, [2029, 3, 1], 380)
    const roll = random()
    let status = 'played'
    if (roll >= 0.93) {
      status = 'no_show'
    } else if (roll >= 0.86) {
      status = 'cancelled'
    }
    const row = bookingBase(`R${pad(i, 6)}`, pick(bookable).id, activity, slot)
    rows.push({ ...row, status, paid_amount: status === 'cancelled' ? '0' : row.amount })
  }
  for (let i = 1; i <= FUTURE_BOOKINGS; i += 1) {
    const activity = pick(ACTIVITY_WEIGHT)
    const slot = freeSlot(activity, [2030, 3, 24], 27)
    const row = bookingBase(`B${pad(i, 6)}`, pick(bookable).id, activity, slot)
    const roll = random()
    let paid = row.amount
    if (roll >= 0.8) {
      paid = '100'
    } else if (roll >= 0.5) {
      paid = '0'
    }
    rows.push({ ...row, status: 'upcoming', paid_amount: paid })
  }
  rows.sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id.localeCompare(b.id))
  model.bookings.push(...rows)

  const add = (row) => {
    model.bookings.push(row)
    return row
  }
  const base = (id, day, hour, resource = 'KURT-2', customerId = clean[20].id) =>
    bookingBase(id, customerId, 'TENIS', { resource, day, hour })
  const special = (row, status, paid) => ({ ...row, status, amount: '300', paid_amount: paid })

  // Cases that load.
  const everything = add(special(base('B-VSE', '2030-04-02', 21, 'KURT-6', 'K-VSE'), 'upcoming', '300'))
  addCase('A future paid booking of K-VSE', 'bookings', everything, 'Part of "everything at once".')
  const retired = add(special(base('R-ZRUSENY-KURT', '2029-05-05', 21, 'KURT-9'), 'played', '300'))
  addCase('History on the retired court', 'bookings', retired, 'A future booking there would fail the go-live gate.')
  add(special({ ...base('R-SMIS', '2030-03-10', 21, 'KURT-6'), order_id: 'O-SMIS' }, 'played', '300'))
  const mixed = add(special({ ...base('B-SMIS', '2030-04-03', 21, 'KURT-6'), order_id: 'O-SMIS' }, 'upcoming', '0'))
  addCase('A mixed order', 'bookings', mixed, 'R-SMIS is past, B-SMIS future: only the future share is due.')
  const twoCourts = add(
    special({ ...base('B-DVA-1', '2030-04-04', 21, 'KURT-5'), order_id: 'O-DVA' }, 'upcoming', '300'),
  )
  add(special({ ...base('B-DVA-2', '2030-04-04', 21, 'KURT-6'), order_id: 'O-DVA' }, 'upcoming', '300'))
  addCase('One order, two courts', 'bookings', twoCourts, 'B-DVA-1 and B-DVA-2.')
  const benefit = add({
    ...special(base('B-KARTA', '2030-04-05', 21, 'KURT-6'), 'upcoming', '300'),
    benefit_provider_id: 'BEN-A',
    benefit_cards: '2',
    benefit_cards_used: '2',
  })
  addCase('A benefit card booking', 'bookings', benefit, 'Two cards, both used.')
  const underWay = add({
    ...special(base('B-PROBIHA', '2030-03-23', 21, 'KURT-6'), 'upcoming', '300'),
    ends_at: '2030-03-23T22:30',
  })
  addCase('Under way at the cutover', 'bookings', underWay, 'Ends after the cutover, so it counts as future.')
  for (const [id, day, name] of [
    ['B-LETNI-CAS-RANO', '2030-03-31', 'A normal hour on the spring DST day'],
    ['B-ZIMNI-CAS-RANO', '2030-10-27', 'A normal hour on the autumn DST day'],
  ]) {
    addCase(name, 'bookings', add(special(base(id, day, 21, 'KURT-6'), 'upcoming', '300')), 'Reads as usual.')
  }
  const erasedBooking = add(special(base('R-SMAZANA', '2030-02-08', 21, 'KURT-6', 'K-SMAZANA'), 'played', '300'))
  addCase(
    'A booking of the erased person',
    'bookings',
    erasedBooking,
    'Follows K-SMAZANA to a skip once she is erased.',
  )
  const dst = (id, day, hour) => ({
    ...special(base(id, day, 12, 'KURT-1'), 'upcoming', '300'),
    starts_at: `${day}T${hour}`,
    ends_at: `${day}T${hour.replace('02', '03')}`,
  })
  addDefect(
    'bookings',
    dst('B-LETNI-CAS', '2030-03-31', '02:30'),
    'LOCAL_TIME_MISSING',
    'blocker',
    'check',
    'starts_at',
    'Design §3.1: 02:30 does not exist that night.',
  )
  addDefect(
    'bookings',
    dst('B-ZIMNI-CAS', '2030-10-27', '02:30'),
    'LOCAL_TIME_AMBIGUOUS',
    'warning',
    'check',
    'starts_at',
    'Design §3.1: 02:30 happens twice that night; the first is taken.',
  )

  // Defects found at `check`.
  addDefect(
    'bookings',
    special(base('B-PREKRYV-1', '2030-04-08', 21, 'KURT-1'), 'upcoming', '300'),
    'BOOKING_OVERLAP',
    'blocker',
    'check',
    'starts_at',
    'Overlaps B-PREKRYV-2.',
  )
  addDefect(
    'bookings',
    special(base('B-PREKRYV-2', '2030-04-08', 21, 'KURT-1'), 'upcoming', '300'),
    'BOOKING_OVERLAP',
    'blocker',
    'check',
    'starts_at',
    'Overlaps B-PREKRYV-1.',
  )
  addDefect(
    'bookings',
    special(base('B-KURT-NENI', '2030-04-08', 21, 'KURT-77'), 'upcoming', '300'),
    'RESOURCE_UNKNOWN',
    'blocker',
    'check',
    'resource_id',
    'No such court in resources.',
  )
  addDefect(
    'bookings',
    special(base('R-ZAKAZNIK-NENI', '2029-06-08', 21, 'KURT-6', 'K-NENI'), 'played', '300'),
    'CUSTOMER_UNKNOWN',
    'skip',
    'check',
    'customer_id',
    'A past booking: skipped.',
  )
  addDefect(
    'bookings',
    special(base('R-CEKA', '2030-03-15', 21, 'KURT-6'), 'on_hold', '0'),
    'HOLD_NOT_MOVED',
    'skip',
    'check',
    'status',
    'Waiting for payment in the old system.',
  )
  addDefect(
    'bookings',
    special(base('R-MINULE-BUDOUCI', '2029-08-08', 21, 'KURT-6'), 'upcoming', '300'),
    'STATUS_CONTRADICTS_CUTOVER',
    'blocker',
    'check',
    'status',
    'Design §8.1: a past upcoming.',
  )
  addDefect(
    'bookings',
    special(base('B-BUDOUCI-ODEHRANA', '2030-04-09', 21, 'KURT-6'), 'played', '300'),
    'STATUS_CONTRADICTS_CUTOVER',
    'blocker',
    'check',
    'status',
    'Design §8.1: a future played.',
  )

  // Defects `validateRow` finds.
  addDefect(
    'bookings',
    special(base('B-STAV', '2030-04-10', 21, 'KURT-6'), 'archiv', '300'),
    'STATUS_UNKNOWN',
    'blocker',
    'format',
    'status',
    'The map holds the word, the format does not know what it maps to.',
  )
  addDefect(
    'bookings',
    { ...special(base('B-BEZ-PLATBY', '2030-04-11', 21, 'KURT-6'), 'upcoming', ''), paid_amount: '' },
    'VALUE_REQUIRED',
    'blocker',
    'format',
    'paid_amount',
    'A future booking must say what was paid.',
  )
  addDefect(
    'bookings',
    { ...special(base('B-CENA-SLOVY', '2030-04-12', 21, 'KURT-6'), 'upcoming', '300'), amount: 'zdarma' },
    'MONEY_INVALID',
    'blocker',
    'format',
    'amount',
    'A word, not an amount.',
  )
  addDefect(
    'bookings',
    { ...special(base('R-ZAPORNA', '2029-09-08', 21, 'KURT-6'), 'played', '300'), amount: '-100' },
    'MONEY_NEGATIVE',
    'skip',
    'format',
    'amount',
    'A past booking: skipped.',
  )
  addDefect(
    'bookings',
    { ...special(base('R-TISICINY', '2029-09-09', 21, 'KURT-6'), 'played', '300'), amount: '320.505' },
    'MONEY_TOO_MANY_DECIMALS',
    'blocker',
    'format',
    'amount',
    'Blocks at any date (design §3.1).',
  )
  addDefect(
    'bookings',
    { ...special(base('R-EURA', '2029-09-10', 21, 'KURT-6'), 'played', '300'), currency: 'EUR' },
    'CURRENCY_MISMATCH',
    'blocker',
    'format',
    'currency',
    'Blocks at any date (ADR-0046).',
  )
  addDefect(
    'bookings',
    { ...special(base('R-CAS-VADNY', '2029-09-11', 21, 'KURT-6'), 'played', '300'), ends_at: 'pozdě večer' },
    'INSTANT_INVALID',
    'skip',
    'format',
    'ends_at',
    'A past booking: skipped.',
  )
}

const visits = () => {
  const played = model.bookings.filter((row) => row.status === 'played' && row.id.startsWith('R0'))
  for (const [index, row] of played.slice(0, 500).entries()) {
    model.visits.push({
      id: `NV-${pad(index + 1, 5)}`,
      customer_id: row.customer_id,
      booking_id: row.id,
      day: row.starts_at.slice(0, 10),
      checked_in_at: row.starts_at.replace(/:00$/, ':05'),
    })
  }
  model.visits.push({ id: 'NV-BEZ-REZERVACE', customer_id: clean[6].id, day: '2030-02-02' })
  addCase('A visit with no booking', 'visits', { id: 'NV-BEZ-REZERVACE' }, 'Plain attendance.')
  addDefect(
    'visits',
    { id: 'NV-DEN', customer_id: clean[7].id, day: '2030-13-01' },
    'DATE_INVALID',
    'skip',
    'format',
    'day',
    'A month the calendar does not have.',
  )
}

const openMoney = () => {
  const paid = model.bookings.filter((row) => row.status === 'played' && row.id.startsWith('R0'))
  for (const [index, row] of paid.slice(0, 500).entries()) {
    model.past_payments.push({
      id: `P-${pad(index + 1, 5)}`,
      customer_id: row.customer_id,
      booking_id: row.id,
      paid_at: `${row.starts_at}:00+01:00`,
      amount: `${row.amount.includes('.') ? `${row.amount}0` : `${row.amount}.00`}`,
      method_label: pick(['Hotově', 'Kartou', 'Převodem; účet klubu']),
      reference: index % 3 === 0 ? `DOK-${pad(index, 5)}` : '',
    })
  }
  const refund = {
    id: 'P-VRACENI',
    customer_id: clean[8].id,
    booking_id: paid[0].id,
    paid_at: '2029-12-01T10:00:00+01:00',
    amount: '-150.00',
    method_label: 'Vráceno',
  }
  model.past_payments.push(refund)
  addCase('A refund in the past', 'past_payments', refund, 'A negative amount is allowed here.')
  addDefect(
    'past_payments',
    {
      id: 'P-BEZ-KLIENTA',
      customer_id: 'K-NENI',
      booking_id: paid[1].id,
      paid_at: '2029-12-01T10:00:00+01:00',
      amount: '100.00',
    },
    'CUSTOMER_UNKNOWN',
    'skip',
    'check',
    'customer_id',
    'Class S: skipped.',
  )
  addDefect(
    'past_payments',
    { id: 'P-K-NICEMU', customer_id: clean[9].id, paid_at: '2029-12-01T10:00:00+01:00', amount: '100.00' },
    'PAYMENT_WITHOUT_TARGET',
    'skip',
    'check',
    'order_id',
    'Design §3.3: order or booking.',
  )
  for (let i = 1; i <= 40; i += 1) {
    model.credit_balances.push({
      customer_id: clean[i * 2].id,
      balance: `${between(1, 40) * 25}.${pick(['00', '50'])}`,
      as_of: '2030-03-23',
    })
  }
  model.credit_balances.push({ customer_id: 'K-VSE', balance: '750.00', as_of: '2030-03-23' })
  addDefect(
    'credit_balances',
    { customer_id: clean[95].id, balance: '-50.00', as_of: '2030-03-23' },
    'CREDIT_NEGATIVE',
    'blocker',
    'format',
    'balance',
    'Owed money belongs in debts.',
  )
  for (let i = 1; i <= 15; i += 1) {
    model.debts.push({
      id: `D-${i}`,
      customer_id: clean[i * 6 + 1].id,
      amount: `${between(4, 24) * 25}.00`,
      due_at: '2030-02-28T23:59',
      kind: i % 4 === 0 ? 'fee' : 'charge',
      label: i % 4 === 0 ? 'Poplatek za pozdní storno' : 'Nezaplacená rezervace',
    })
  }
  model.debts.push({
    id: 'D-VSE',
    customer_id: 'K-VSE',
    amount: '300.00',
    due_at: '2030-02-28T23:59',
    kind: 'charge',
    label: 'Nezaplacená rezervace',
  })
  for (let i = 1; i <= 20; i += 1) {
    model.billing_documents.push({
      id: `DOK-${i}`,
      number: `U2029${pad(i, 5)}`,
      kind: i % 7 === 0 ? 'invoice' : 'receipt',
      customer_id: clean[i].id,
      total: '320.00',
      issued_at: '2029-11-11T12:00',
    })
  }
  addDefect(
    'billing_documents',
    {
      id: 'DOK-CESTA',
      number: 'U202999999',
      kind: 'receipt',
      total: '320.00',
      issued_at: '2029-11-11T12:00',
      pdf_file: '../../mimo/doklad.pdf',
    },
    'FILE_NAME_INVALID',
    'skip',
    'format',
    'pdf_file',
    'A path, not a plain name.',
  )
}

config()
people()
holdings()
bookings()
visits()
openMoney()

// ---- Writing. ----

const PROFILE_DATE_FORMATS = ['d.M.yyyy', 'd.M.yyyy H:mm', 'H:mm']

const toCanonicalCell = (row, column) => column.value ?? row[column.name] ?? ''

const csvQuote = (text, delimiter) =>
  text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text

const dateShape = /^(\d{4})-(\d{2})-(\d{2})$/
const instantShape = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/
const timeShape = /^(\d{2}):(\d{2})$/

const toSourceDate = (value) => {
  const match = dateShape.exec(value)
  return match ? `${Number(match[3])}.${Number(match[2])}.${match[1]}` : value
}
const toSourceInstant = (value) => {
  const match = instantShape.exec(value)
  return match ? `${Number(match[3])}.${Number(match[2])}.${match[1]} ${Number(match[4])}:${match[5]}` : value
}
const toSourceTime = (value) => {
  const match = timeShape.exec(value)
  return match ? `${Number(match[1])}:${match[2]}` : value
}

const toSourceText = (value, column) => {
  if (column.map) {
    if (value === '') {
      return ''
    }
    const word = Object.keys(column.map).find((key) => column.map[key] === value)
    if (word === undefined) {
      throw new Error(`${column.name}: no source word for one of the model's values`)
    }
    return word
  }
  switch (column.kind) {
    case 'm':
      return value.replace('.', ',')
    case 'd':
      return toSourceDate(value)
    case 'i':
    case 'it':
      return toSourceInstant(value)
    case 't':
      return toSourceTime(value)
    default:
      return value
  }
}

const isRealDate = (year, month, day) => {
  const when = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)))
  return when.getUTCMonth() === Number(month) - 1 && when.getUTCDate() === Number(day)
}

const toExcelCell = (value, column) => {
  if (value === '') {
    return null
  }
  if (column.kind === 'm' && String(Number(value)) === value) {
    return Number(value)
  }
  if (column.kind === 'n' && /^\d+$/.test(value)) {
    return Number(value)
  }
  if (column.kind === 'd') {
    const match = dateShape.exec(value)
    if (match && isRealDate(match[1], match[2], match[3])) {
      return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    }
  }
  if (column.kind === 'i') {
    const match = instantShape.exec(value)
    if (match) {
      const [, y, m, d, h, i] = match
      return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(i)))
    }
  }
  return toSourceText(value, column)
}

const canonicalCsv = (entry) => {
  const { columns } = entry
  const lines = [columns.map((column) => column.name).join(',')]
  for (const row of model[entry.target]) {
    lines.push(columns.map((column) => csvQuote(toCanonicalCell(row, column), ',')).join(','))
  }
  return `${lines.join('\n')}\n`
}

const sourceCsv = (entry) => {
  const columns = entry.columns.filter((column) => column.value === undefined)
  const extras = entry.extraColumns ?? []
  const header = [...columns.map((column) => column.header), ...extras.map((extra) => extra.header)]
  const lines = [header.map((name) => csvQuote(name, ';')).join(';')]
  model[entry.target].forEach((row, index) => {
    const cells = columns.map((column) => {
      const text = toSourceText(row[column.name] ?? '', column)
      // Messy on purpose: stray spaces around a surname, which `adapt` trims.
      return column.name === 'last_name' && index % 17 === 0 && text ? ` ${text}  ` : text
    })
    const all = [...cells, ...extras.map((extra) => extra.cell(row, index))]
    lines.push(all.map((cell) => csvQuote(cell, ';')).join(';'))
    if (index === 40) {
      lines.push('')
    }
  })
  return iconv.encode(`${lines.join('\r\n')}\r\n`, 'windows-1250')
}

const writeWorkbook = async (path) => {
  const workbook = new ExcelJS.Workbook()
  workbook.created = new Date(Date.UTC(2030, 2, 23))
  workbook.modified = workbook.created
  for (const entry of SPEC.filter((candidate) => candidate.source.sheet)) {
    const sheet = workbook.addWorksheet(entry.source.sheet)
    const columns = entry.columns.filter((column) => column.value === undefined)
    sheet.addRow(columns.map((column) => column.header))
    for (const row of model[entry.target]) {
      const added = sheet.addRow(columns.map((column) => toExcelCell(row[column.name] ?? '', column)))
      added.eachCell((cell) => {
        if (cell.value instanceof Date) {
          cell.numFmt = 'd.m.yyyy h:mm'
        }
      })
    }
  }
  await workbook.xlsx.writeFile(path)
}

const profileJson = () => ({
  name: 'fake-centre',
  decimalComma: true,
  dateFormats: PROFILE_DATE_FORMATS,
  files: SPEC.map((entry) => ({
    target: entry.target,
    source: entry.source,
    columns: Object.fromEntries(
      entry.columns.map((column) => {
        if (column.value !== undefined) {
          return [column.name, { value: column.value }]
        }
        return [column.name, column.map ? { from: column.header, map: column.map } : { from: column.header }]
      }),
    ),
  })),
})

const money2 = (rows, column) => {
  const cents = rows.reduce((sum, row) => sum + Math.round(Number(row[column]) * 100), 0)
  return (cents / 100).toFixed(2)
}

const defectRows = new Set(
  defects.filter((d) => d.layer !== 'live' && ['blocker', 'skip'].includes(d.severity)).map((d) => d.row),
)
const loadable = (target) => model[target].filter((row) => !defectRows.has(row))

const manifest = {
  formatVersion: 1,
  sourceLabel: 'stara-evidence-testov',
  exportedAt: '2030-03-23T22:15:00+01:00',
  cutoverAt: `${CUTOVER}:00+01:00`,
  defaultVatBp: 2100,
  actingStaffMemberId: '00000000-0000-4000-8000-000000000001',
  fullExport: true,
  controlTotals: {
    customers: loadable('customers').length,
    futureBookings: loadable('bookings').filter((row) => row.status === 'upcoming').length,
    activePasses: new Set(loadable('passes').map((row) => row.id)).size,
    totalCredit: money2(loadable('credit_balances'), 'balance'),
    totalDebts: money2(loadable('debts'), 'amount'),
    remainingVoucherValue: money2(loadable('gift_vouchers'), 'remaining_value'),
  },
}

const rowNumberOf = (target, row) => model[target].indexOf(row) + 1

const defectLine = (defect) =>
  `| ${defect.code} | ${defect.severity} | ${defect.layer} | ${defect.target} | ${rowNumberOf(defect.target, defect.row)} | ${defect.row.id ?? defect.row.customer_id ?? ''} | ${defect.column ?? ''} | ${defect.note} |`

const defectsMd = () =>
  [
    '# Fake centre: what is wrong in it, on purpose',
    '',
    'Generated by `api/scripts/generate-fake-centre.mjs`, with the rest of this folder. Sportovní areál Testov does not exist. Its names, e-mails (`@example.com`), phones and layout are invented, and no product’s export was looked at.',
    '',
    `The cutover is ${CUTOVER}, far ahead on purpose, so "future" here stays future for years. A test that needs a booking to happen today moves the clock.`,
    '',
    '`manifest.actingStaffMemberId` is a placeholder: a test replaces it with a real staff member, or gets `ACTING_STAFF_UNKNOWN`.',
    '',
    '## Defects',
    '',
    'One row per problem, read by `adapt.e2e-spec` and meant for `check.e2e-spec`. **Row** counts data rows of the canonical file: 1 is the row under the header.',
    '',
    '**Layer** says who finds it:',
    '',
    '- `format`: `validateRow`. `adapt.e2e-spec` holds these to exactly this list.',
    '- `check`: a rule of `check`, held by `check.e2e-spec`.',
    '- `live`: needs live state the test sets up; the Note says which.',
    '',
    'Removing every row with severity `blocker` or `skip` in layers `format` and `check` leaves a set that blocks nothing and breaks no reference. No other row names those rows. `live` rows stay, because they load on a database without that state.',
    '',
    '| Code | Severity | Layer | File | Row | Id | Column | Note |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...defects.map(defectLine),
    '',
    '## Not rows of this fixture',
    '',
    '- `FILE_NOT_LOADABLE_YET`: every `pending` file here has rows, so `check` warns on each and `commit` refuses. A commit test drops those files.',
    '- `ACTING_STAFF_UNKNOWN`: the placeholder above.',
    '- `COLUMN_UNKNOWN`, `COLUMN_MISSING`, `COLUMN_DUPLICATED`, `FILE_UNKNOWN`, `FILE_MISSING`, `MANIFEST_*`: refused before a row is written, so one would stop the whole folder. `format.e2e-spec` holds them.',
    '- `GROUP_MEMBERSHIP_MANAGED`: an api answer, not a row problem.',
    '',
    '## Cases that load',
    '',
    '| Case | File | Id | Note |',
    '| --- | --- | --- | --- |',
    ...cases.map((item) => `| ${item.name} | ${item.target} | ${item.id} | ${item.note} |`),
    '',
  ].join('\n')

const writeOut = async () => {
  // `expected/` stays: check-summary.json in it is a golden file of check.e2e-spec, not this script's output.
  for (const folder of ['source', 'canonical']) {
    rmSync(join(ROOT, folder), { recursive: true, force: true })
    mkdirSync(join(ROOT, folder), { recursive: true })
  }
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`
  writeFileSync(join(ROOT, 'source/manifest.json'), manifestText)
  writeFileSync(join(ROOT, 'canonical/manifest.json'), manifestText)
  for (const entry of SPEC) {
    writeFileSync(join(ROOT, `canonical/${entry.target}.csv`), canonicalCsv(entry))
    if (!entry.source.sheet) {
      writeFileSync(join(ROOT, `source/${entry.source.file}`), sourceCsv(entry))
    }
  }
  await writeWorkbook(join(ROOT, `source/${WORKBOOK}`))
  writeFileSync(join(ROOT, 'profile.json'), `${JSON.stringify(profileJson(), null, 2)}\n`)
  writeFileSync(
    join(ROOT, 'expected/rows.json'),
    `${JSON.stringify(Object.fromEntries(SPEC.map((entry) => [entry.target, model[entry.target].length])), null, 2)}\n`,
  )
  writeFileSync(join(ROOT, 'defects.md'), defectsMd())
  writeFileSync(
    join(ROOT, '.gitattributes'),
    '# Byte-for-byte: the source is Windows-1250 and the spec compares bytes.\n* -text\n',
  )
}

await writeOut()
