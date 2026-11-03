// `node scripts/generate-import-fixture.mjs --out <dir> [flags]`: the volume set of the performance gate, in canonical form
// (data migration design §11, §17.1). Everything is invented, and it has no defects on purpose: `check` should find nothing
// to refuse, so what is measured is the load. Only this script is committed. Never write the output under `api/`.
//
//   --bookings 500000     all bookings of the first load; the others follow from it unless named
//   --customers 20000     --future 5000   --visits 400000   --payments 100000   --passes 3000
//   --changed 0           percent changed against the first load of the same flags: the final load's export
//   --pdfs 0              billing documents that bring a PDF, in billing_pdfs/
//   --pdf-kb 50           the size of each
//   --cutover 2026-11-02T22:00:00+01:00
//   --staff <uuid>        manifest.actingStaffMemberId
//
// Rows are seeded by file and index, never by a running stream, so `--changed 2` differs from the first load only where it
// means to, and the same flags always write the same bytes.
import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'

const { values: flags } = parseArgs({
  options: {
    out: { type: 'string' },
    bookings: { type: 'string', default: '500000' },
    customers: { type: 'string' },
    future: { type: 'string' },
    visits: { type: 'string' },
    payments: { type: 'string' },
    passes: { type: 'string' },
    changed: { type: 'string', default: '0' },
    pdfs: { type: 'string', default: '0' },
    'pdf-kb': { type: 'string', default: '50' },
    cutover: { type: 'string', default: '2026-11-02T22:00:00+01:00' },
    staff: { type: 'string', default: '00000000-0000-4000-8000-000000000001' },
  },
})
if (!flags.out) throw new Error('Give --out <dir>, outside api/.')

const BOOKINGS = Number(flags.bookings)
// §11's reference centre: 20 000 customers, 500 000 bookings, about 5 000 future, 400 000 visits.
const scaled = (flag, perBooking) =>
  flag === undefined ? Math.max(1, Math.round(BOOKINGS * perBooking)) : Number(flag)
const CUSTOMERS = scaled(flags.customers, 0.04)
const FUTURE = scaled(flags.future, 0.01)
const VISITS = scaled(flags.visits, 0.8)
const PAYMENTS = scaled(flags.payments, 0.2)
const PASSES = scaled(flags.passes, 0.006)
const CREDIT = Math.round(CUSTOMERS * 0.15)
const DEBTS = Math.round(CUSTOMERS * 0.075)
const MEMBERSHIPS = Math.round(CUSTOMERS * 0.075)
const GROUP_ROWS = Math.round(CUSTOMERS * 0.15)
const VOUCHERS = Math.round(CUSTOMERS * 0.1)
const NOTES = Math.round(CUSTOMERS * 0.1)
const DOCUMENTS = Math.round(CUSTOMERS * 2.5)
const PDFS = Math.min(Number(flags.pdfs), DOCUMENTS)
const PDF_BYTES = Number(flags['pdf-kb']) * 1024
const CHANGED = Number(flags.changed)
const NEW_BOOKINGS = Math.round((BOOKINGS * CHANGED) / 100)

const OUT = flags.out
const CUTOVER = new Date(flags.cutover)
const YEAR = CUTOVER.getUTCFullYear()
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const PRAGUE_OFFSET_MS = HOUR_MS

// mulberry32, seeded per file and row: see the header.
const FILE_SEEDS = { customer: 1, booking: 2, visit: 3, money: 4, holding: 5, note: 6 }
const rowRandom = (file, index) => {
  let state = Math.imul(index + 1, 2654435761) ^ Math.imul(FILE_SEEDS[file], 40503)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const pad = (value, length = 2) => String(value).padStart(length, '0')
/** One row in fifty at 2 %, and the same rows every run. */
const isChanged = (index) => CHANGED > 0 && index % Math.round(100 / CHANGED) === 0
const pick = (random, list) => list[Math.floor(random() * list.length)]

const FIRST_NAMES = ['Adéla', 'Božena', 'Dagmar', 'Eliška', 'Jiřina', 'Čeněk', 'Dušan', 'Jiří', 'Luboš', 'Matěj']
const LAST_NAMES = ['Testovská', 'Vzorná', 'Ukázková', 'Příkladná', 'Zkušební', 'Modelová', 'Pokusná', 'Cvičná']

// Local wall-clock parts: the format reads a time without an offset as the centre's. Prague in winter is enough here, as
// a booking's hour needs only to be readable and to fall on the grid.
const localOf = (ms) => new Date(ms + PRAGUE_OFFSET_MS).toISOString()
const localMinute = (ms) => localOf(ms).slice(0, 16)
const localDay = (ms) => localOf(ms).slice(0, 10)
const money = (minor) => `${String(Math.trunc(minor / 100))}.${pad(minor % 100)}`

/** Rows to a file by the 64 KB, so a set of millions never sits in memory. */
const csvFile = (name, header) => {
  const fd = openSync(join(OUT, `${name}.csv`), 'w')
  let buffered = `${header}\n`
  return {
    row(cells) {
      buffered += `${cells.join(',')}\n`
      if (buffered.length > 65_536) {
        writeSync(fd, buffered)
        buffered = ''
      }
    },
    close() {
      writeSync(fd, buffered)
      closeSync(fd)
    },
  }
}

const whole = (name, text) => writeFileSync(join(OUT, `${name}.csv`), `${text.trim()}\n`)

// ---- Configuration: one big centre. 24 courts, 15 hours a day, is 360 slots a day, so 500 000 bookings reach back four years.

const COURTS = [
  ...Array.from({ length: 16 }, (_, at) => ({ id: `KURT-${String(at + 1)}`, activity: 'TENIS', surface: 'clay' })),
  ...Array.from({ length: 4 }, (_, at) => ({ id: `SQ-${String(at + 1)}`, activity: 'SQUASH', surface: 'wood' })),
  ...Array.from({ length: 4 }, (_, at) => ({ id: `BAD-${String(at + 1)}`, activity: 'BADMINTON', surface: 'wood' })),
]
const FIRST_HOUR = 7
const HOURS_A_DAY = 15
const SLOTS_A_DAY = COURTS.length * HOURS_A_DAY
// Of the first load, whatever `--changed` adds: a customer's dates and the hours' start must not move with it.
const pastDays = Math.ceil(BOOKINGS / SLOTS_A_DAY) + 2
const FIRST_DAY = `${String(new Date(CUTOVER.getTime() - 2 * pastDays * DAY_MS).getUTCFullYear())}-01-01`
const CUTOVER_DAY_MS = Date.parse(`${localDay(CUTOVER.getTime())}T00:00:00.000Z`) - PRAGUE_OFFSET_MS

const writeConfig = () => {
  whole(
    'activities',
    `id,name,sort_order,slot_minutes,min_minutes,max_minutes,offered_minutes,horizon_days,pay_later_allowed
TENIS,Tenis,1,30,60,180,60;90;120,30,true
SQUASH,Squash,2,30,30,120,30;60,14,false
BADMINTON,Badminton,3,60,60,120,60;120,14,false`,
  )
  whole(
    'add_ons',
    `id,activity_id,name,price,currency,unit,online_enabled,sort_order,vat_bp
AO-1,TENIS,Půjčení rakety,80.00,CZK,per_booking,true,1,2100`,
  )
  whole(
    'benefit_providers',
    `id,name,mark,activity_id,minutes_per_card
BEN-A,Benefit Testov,BT,TENIS,60`,
  )
  whole(
    'centre_settings',
    `hold_minutes,late_cancel_limit_count,late_cancel_period_days,late_cancel_deposit,max_courts_at_once,check_in_mode,reminder_lead_hours,anonymise_after_months
15,3,30,100.00,4,when_needed,24,120`,
  )
  whole(
    'company',
    `legal_name,ico,dic,address_line_1,address_line_2,country,vat_payer
Sportovní areál Objem s.r.o.,00000019,CZ00000019,Vzorová 1,000 00 Testov,CZ,true`,
  )
  whole(
    'customer_groups',
    `id,name,sort_order,join_rule,validity_kind,valid_until_date,valid_until_month_day
G-CLEN,Členové klubu,1,manual,permanent,,
G-ROCNI,Roční členové,4,membership,permanent,,`,
  )
  whole(
    'discount_codes',
    `id,code,percent_bp,valid_from,valid_to,uses_remaining
DC-1,OBJEM-KLUB-2026,500,,,12`,
  )
  whole(
    'number_series',
    `kind,pattern,year,start_number
receipt,U{YYYY}{NNNNN},${String(YEAR)},1
invoice,F{YYYY}{NNNNN},${String(YEAR)},1
credit_note,D{YYYY}{NNNNN},${String(YEAR)},1`,
  )
  whole('opening_exceptions', 'id,resource_id,kind,date_from,date_to,opens_at,closes_at,reason')
  whole('closures', 'id,resource_id,starts_at,ends_at,reason_kind,reason')
  const weekdays = [1, 2, 3, 4, 5, 6, 7].map((day) => `OH-CENTRE,,${FIRST_DAY},${String(day)},07:00,22:00`)
  whole('opening_hours', ['id,resource_id,valid_from,weekday,opens_at,closes_at', ...weekdays].join('\n'))
  whole(
    'price_lists',
    `id,activity_id,name,valid_from,valid_to,unit,vat_bp,line_kind,weekdays,from_time,to_time,group_id,amount,currency,surcharge_name,surcharge_unit
PL-TENIS,TENIS,Tenis,${String(YEAR)}-01-01,,per_hour,2100,price,1;2;3;4;5;6;7,07:00,22:00,,320.00,CZK,,
PL-SQUASH,SQUASH,Squash,${String(YEAR)}-01-01,,per_hour,2100,price,1;2;3;4;5;6;7,07:00,22:00,,240.00,CZK,,
PL-BADM,BADMINTON,Badminton,${String(YEAR)}-01-01,,per_hour,2100,price,1;2;3;4;5;6;7,07:00,22:00,,300.00,CZK,,`,
  )
  whole(
    'products',
    `id,kind,name,price,currency,vat_bp,validity_months,period_months,group_id,activity_id,uses,minutes_per_use
PR-10,pass,Permanentka 10 vstupů,2600.00,CZK,2100,12,,,TENIS,10,60
PR-10,pass,Permanentka 10 vstupů,2600.00,CZK,2100,12,,,SQUASH,10,60
PR-CLEN,membership,Členství na rok,1500.00,CZK,2100,,12,G-ROCNI,,,
PR-POUKAZ,gift_voucher,Dárkový poukaz,1000.00,CZK,0,,,,,,`,
  )
  const courts = COURTS.map(
    ({ id, activity, surface }, at) => `${id},${id},${activity},${String(at + 1)},${surface},true,true`,
  )
  whole('resources', ['id,name,activity_id,sort_order,surface,indoor,floodlights', ...courts].join('\n'))
}

// ---- Customers. An id repeats in several files, so `customerId` is the one spelling.

const customerId = (index) => `K${pad(index + 1, 6)}`

const writeCustomers = () => {
  const customers = csvFile(
    'customers',
    'id,first_name,last_name,email,phone,language,customer_number,date_of_birth,created_at,last_visit_at,blocked_at,block_reason,anonymised_at',
  )
  const consents = csvFile('consents', 'customer_id,kind,granted,given_at')
  const firstMs = CUTOVER.getTime() - (pastDays + 200) * DAY_MS
  for (let index = 0; index < CUSTOMERS; index++) {
    const random = rowRandom('customer', index)
    const first = pick(random, FIRST_NAMES)
    const drawn = pick(random, LAST_NAMES)
    const last = isChanged(index) ? 'Změněná' : drawn
    const created = localMinute(firstMs + Math.floor(random() * 150) * DAY_MS)
    const birthYear = 1950 + Math.floor(random() * 50)
    customers.row([
      customerId(index),
      first,
      last,
      `zakaznik.${String(index + 1)}@example.com`,
      `+420700${pad(index + 1, 6)}`,
      random() < 0.9 ? 'cs' : 'en',
      index % 5 === 0 ? String(2000 + index) : '',
      `${String(birthYear)}-${pad(1 + Math.floor(random() * 12))}-${pad(1 + Math.floor(random() * 28))}`,
      created,
      localMinute(CUTOVER.getTime() - Math.floor(random() * 200) * DAY_MS),
      '',
      '',
      '',
    ])
    consents.row([customerId(index), 'terms', 'true', created])
    consents.row([customerId(index), 'privacy', 'true', created])
  }
  customers.close()
  consents.close()
}

const writeCustomerExtras = () => {
  const notes = csvFile('customer_notes', 'id,customer_id,text,created_at')
  for (let index = 0; index < NOTES; index++) {
    notes.row([
      `N-${String(index + 1)}`,
      customerId(index * 7),
      'Poznámka z objemové sady',
      localMinute(CUTOVER.getTime() - 30 * DAY_MS),
    ])
  }
  notes.close()
  const groups = csvFile('group_memberships', 'customer_id,group_id,valid_from,valid_until')
  for (let index = 0; index < GROUP_ROWS; index++) {
    groups.row([customerId(index * 3), 'G-CLEN', `${String(YEAR - 1)}-09-01`, ''])
  }
  groups.close()
}

// ---- Bookings, visits, past payments. A booking is a slot: its index says its court and hour, so no two ever overlap.

const courtOf = (slot) => COURTS[slot % COURTS.length]
const pastStartMs = (index) => {
  const slot = index
  const dayBack = 1 + Math.floor(slot / SLOTS_A_DAY)
  const hour = FIRST_HOUR + Math.floor((slot % SLOTS_A_DAY) / COURTS.length)
  return CUTOVER_DAY_MS - dayBack * DAY_MS + hour * HOUR_MS - PRAGUE_OFFSET_MS
}
const futureStartMs = (index) => {
  const days = Math.max(14, Math.ceil(FUTURE / 170))
  const dayAhead = 1 + (index % days)
  const hour = FIRST_HOUR + (Math.floor(index / days) % HOURS_A_DAY)
  return CUTOVER_DAY_MS + dayAhead * DAY_MS + hour * HOUR_MS - PRAGUE_OFFSET_MS
}
const futureCourt = (index) =>
  COURTS[Math.floor(index / (Math.max(14, Math.ceil(FUTURE / 170)) * HOURS_A_DAY)) % COURTS.length]

const pastBookingsCount = BOOKINGS - FUTURE

/** A skewed pick: a few regulars book a lot, as they do. Two bookings of an order share their customer. */
const customerOfBooking = (index) => {
  const pairStart = index - (index % 2)
  const random = rowRandom('booking', pairStart)
  const draw = random()
  return Math.floor(CUSTOMERS * draw * draw)
}

const pastBooking = (index) => {
  const random = rowRandom('booking', index)
  const draw = random()
  random()
  const status = draw < 0.85 ? 'played' : draw < 0.97 ? 'cancelled' : 'no_show'
  const startMs = pastStartMs(index)
  const court = courtOf(index)
  const amountMinor = court.activity === 'TENIS' ? 32_000 : court.activity === 'SQUASH' ? 24_000 : 30_000
  return {
    id: `R${pad(index + 1, 7)}`,
    // One booking in ten is half of a two-booking order.
    orderId: index % 20 < 2 ? `O${pad(index - (index % 2) + 1, 7)}` : '',
    customer: customerId(customerOfBooking(index)),
    court,
    startMs,
    status,
    amountMinor,
    paidMinor: status === 'cancelled' ? 0 : amountMinor,
  }
}

const writeBookings = () => {
  const out = csvFile(
    'bookings',
    'id,order_id,customer_id,resource_id,activity_id,starts_at,ends_at,status,channel,amount,paid_amount,currency,vat_bp,label,created_at,benefit_provider_id,benefit_cards,benefit_cards_used',
  )
  const visits = csvFile('visits', 'id,customer_id,booking_id,day,checked_in_at')
  const payments = csvFile(
    'past_payments',
    'id,customer_id,order_id,booking_id,paid_at,amount,currency,method_label,reference',
  )
  const pastTotal = pastBookingsCount + NEW_BOOKINGS
  const playedShare = 0.85
  const visitEvery = Math.max(1, Math.round((pastBookingsCount * playedShare) / VISITS))
  const paymentEvery = Math.max(1, Math.round((pastBookingsCount * playedShare) / PAYMENTS))
  let played = 0
  let visitNumber = 0
  let paymentNumber = 0
  for (let index = 0; index < pastTotal; index++) {
    const booking = pastBooking(index)
    out.row([
      booking.id,
      booking.orderId,
      booking.customer,
      booking.court.id,
      booking.court.activity,
      localMinute(booking.startMs),
      localMinute(booking.startMs + HOUR_MS),
      booking.status,
      index % 3 === 0 ? 'desk' : 'online',
      money(booking.amountMinor),
      money(booking.paidMinor),
      'CZK',
      '2100',
      'Rezervace kurtu',
      localMinute(booking.startMs - 2 * DAY_MS),
      '',
      '',
      '',
    ])
    if (booking.status !== 'played') continue
    if (played % visitEvery === 0) {
      visitNumber += 1
      visits.row([
        `NV-${pad(visitNumber, 7)}`,
        booking.customer,
        booking.id,
        localDay(booking.startMs),
        localMinute(booking.startMs + 5 * 60_000),
      ])
    }
    if (played % paymentEvery === 0 && !booking.orderId) {
      paymentNumber += 1
      payments.row([
        `P-${pad(paymentNumber, 7)}`,
        booking.customer,
        '',
        booking.id,
        `${localMinute(booking.startMs)}:00+01:00`,
        money(booking.paidMinor),
        'CZK',
        'Kartou',
        '',
      ])
    }
    played += 1
  }
  const futureTotal = FUTURE + Math.round((FUTURE * CHANGED) / 100)
  for (let index = 0; index < futureTotal; index++) {
    const random = rowRandom('booking', index + 10_000_000)
    const startMs = futureStartMs(index)
    const court = futureCourt(index)
    const amountMinor = 32_000
    const paid = random() < 0.6
    // On the final load a few the customer has since paid for or cancelled.
    const cancelled = isChanged(index) && index % 2 === 0
    const paidNow = isChanged(index) && !cancelled ? !paid : paid
    out.row([
      `B${pad(index + 1, 6)}`,
      '',
      customerId(Math.floor(CUSTOMERS * random())),
      court.id,
      court.activity,
      localMinute(startMs),
      localMinute(startMs + HOUR_MS),
      cancelled ? 'cancelled' : 'upcoming',
      index % 2 === 0 ? 'desk' : 'online',
      money(amountMinor),
      money(paidNow ? amountMinor : 0),
      'CZK',
      '2100',
      'Rezervace kurtu',
      localMinute(CUTOVER.getTime() - 3 * DAY_MS),
      '',
      '',
      '',
    ])
  }
  out.close()
  visits.close()
  payments.close()
}

// ---- Money and holdings: what the ledger gets.

const writeMoney = () => {
  const totals = { creditMinor: 0, debtsMinor: 0, voucherMinor: 0, activePasses: 0 }
  const credit = csvFile('credit_balances', 'customer_id,balance,as_of')
  for (let index = 0; index < CREDIT; index++) {
    const random = rowRandom('money', index)
    const minor = (1 + Math.floor(random() * 40)) * 2_500 + (isChanged(index) ? 5_000 : 0)
    totals.creditMinor += minor
    credit.row([customerId(index * 2), money(minor), localDay(CUTOVER.getTime())])
  }
  credit.close()
  const debts = csvFile('debts', 'id,customer_id,booking_id,amount,currency,due_at,kind,label')
  for (let index = 0; index < DEBTS; index++) {
    const random = rowRandom('money', index + 1_000_000)
    const minor = (1 + Math.floor(random() * 20)) * 2_500 + (isChanged(index) ? 2_500 : 0)
    totals.debtsMinor += minor
    debts.row([
      `D-${String(index + 1)}`,
      customerId(index * 3 + 1),
      '',
      money(minor),
      'CZK',
      localMinute(CUTOVER.getTime() - 20 * DAY_MS),
      'charge',
      'Nezaplacená rezervace',
    ])
  }
  debts.close()
  const validFrom = localDay(CUTOVER.getTime() - 60 * DAY_MS)
  const validUntil = localDay(CUTOVER.getTime() + 300 * DAY_MS)
  const passes = csvFile(
    'passes',
    'id,product_id,customer_id,activity_id,valid_from,valid_until,uses_total,uses_remaining,minutes_per_use,value_per_use',
  )
  for (let index = 0; index < PASSES; index++) {
    const random = rowRandom('holding', index)
    const left = 1 + Math.floor(random() * 9)
    const remaining = isChanged(index) ? Math.max(1, left - 1) : left
    const value = index % 2 === 0 ? '260.00' : ''
    const id = `PS-${String(index + 1)}`
    const customer = customerId(index * 2 + 1)
    totals.activePasses += 1
    passes.row([id, 'PR-10', customer, 'TENIS', validFrom, validUntil, '10', String(remaining), '60', value])
    // Every pass but the first covers two activities, so the rows of one id cross every chunk boundary of an even file.
    if (index > 0)
      passes.row([id, 'PR-10', customer, 'SQUASH', validFrom, validUntil, '10', String(remaining), '60', value])
  }
  passes.close()
  const memberships = csvFile('memberships', 'id,product_id,customer_id,valid_from,valid_until')
  for (let index = 0; index < MEMBERSHIPS; index++) {
    memberships.row([`M-${String(index + 1)}`, 'PR-CLEN', customerId(index * 5 + 2), validFrom, validUntil])
  }
  memberships.close()
  const vouchers = csvFile('gift_vouchers', 'id,product_id,code,face_value,remaining_value,valid_until')
  for (let index = 0; index < VOUCHERS; index++) {
    const random = rowRandom('holding', index + 1_000_000)
    const faceMinor = (1 + Math.floor(random() * 4)) * 50_000
    const left = isChanged(index) ? faceMinor - 10_000 : faceMinor
    totals.voucherMinor += left
    vouchers.row([
      `V-${String(index + 1)}`,
      'PR-POUKAZ',
      `OBJEM-POUKAZ-${pad(index + 1, 6)}`,
      money(faceMinor),
      money(left),
      validUntil,
    ])
  }
  vouchers.close()
  return totals
}

const writeDocuments = () => {
  const documents = csvFile(
    'billing_documents',
    'id,number,kind,customer_id,order_id,total,currency,issued_at,pdf_file',
  )
  const year = YEAR - 1
  for (let index = 0; index < DOCUMENTS; index++) {
    documents.row([
      `DOK-${String(index + 1)}`,
      `U${String(year)}${pad(index + 1, 6)}`,
      'receipt',
      customerId(index % CUSTOMERS),
      '',
      '320.00',
      'CZK',
      `${String(year)}-11-11T12:00`,
      index < PDFS ? `doc-${String(index + 1)}.pdf` : '',
    ])
  }
  documents.close()
  if (PDFS === 0) return
  const folder = join(OUT, 'billing_pdfs')
  mkdirSync(folder, { recursive: true })
  const body = randomBytes(PDF_BYTES)
  const head = Buffer.from('%PDF-1.4\n')
  for (let index = 0; index < PDFS; index++) {
    writeFileSync(join(folder, `doc-${String(index + 1)}.pdf`), Buffer.concat([head, body]))
  }
}

mkdirSync(OUT, { recursive: true })
writeConfig()
writeCustomers()
writeCustomerExtras()
writeBookings()
const totals = writeMoney()
writeDocuments()
writeFileSync(
  join(OUT, 'manifest.json'),
  `${JSON.stringify(
    {
      formatVersion: 1,
      sourceLabel: 'objem',
      exportedAt: new Date(CUTOVER.getTime() + 15 * 60_000).toISOString().replace('Z', '+00:00'),
      cutoverAt: flags.cutover,
      defaultVatBp: 2100,
      actingStaffMemberId: flags.staff,
      fullExport: true,
      controlTotals: {
        customers: CUSTOMERS,
        activePasses: totals.activePasses,
        totalCredit: money(totals.creditMinor),
        totalDebts: money(totals.debtsMinor),
        remainingVoucherValue: money(totals.voucherMinor),
      },
    },
    null,
    2,
  )}\n`,
)
process.stdout.write(`Written to ${OUT}\n`)
