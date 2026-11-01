import { BillingPdfInput, renderBillingPdf } from '../../src/payments/documents/billing-pdf'
import { documentFileName } from '../../src/payments/documents/document-file-name'
import { BillingSnapshot } from '../../src/sales/billing/billing.service'
import { retentionUntil } from '../../src/sales/billing/retention'
import { pdfPages, pdfText } from '../utils/pdf-text'

const PRAGUE = 'Europe/Prague'
const ISSUED = new Date('2026-11-12T16:42:00.000Z')

const line = (overrides: Partial<BillingSnapshot['lines'][number]> = {}): BillingSnapshot['lines'][number] => ({
  purpose: 'charge',
  bookingId: 'b00c0000-0000-4000-8000-000000000001',
  kind: 'court_time',
  label: null,
  amountMinor: 37000,
  vatRateBp: 1200,
  activityName: 'Squash',
  resourceName: 'Kurt 2',
  startsAt: '2026-11-12T17:00:00.000Z',
  endsAt: '2026-11-12T18:00:00.000Z',
  ...overrides,
})

const snapshot = (overrides: Partial<BillingSnapshot> = {}): BillingSnapshot => ({
  templateVersion: 1,
  company: {
    legalName: 'Sportcentrum Jih s.r.o.',
    ico: '87654321',
    dic: 'CZ87654321',
    addressLines: ['Jižní 1234/5', '639 00 Brno'],
    vatPayer: true,
  },
  look: {
    centreName: 'Sportcentrum Jih',
    accentColor: '#0F766E',
    fontPairKey: 'manrope',
    logoDocumentId: null,
    phone: '+420500100200',
    email: 'recepce@sportcentrum-jih.cz',
  },
  timezone: PRAGUE,
  paidAt: ISSUED.toISOString(),
  originalNumber: null,
  refund: null,
  lines: [
    line(),
    line({ kind: 'add_on', label: 'Půjčení rakety', amountMinor: 5000, vatRateBp: 2100, bookingId: null }),
  ],
  vatBreakdown: [
    { rateBp: 1200, grossMinor: 37000, vatMinor: 3964 },
    { rateBp: 2100, grossMinor: 5000, vatMinor: 868 },
  ],
  tender: 'cash',
  roundingMinor: 0,
  tenderedMinor: 50000,
  changeMinor: 8000,
  ...overrides,
})

const input = (overrides: Partial<BillingPdfInput> = {}): BillingPdfInput => ({
  kind: 'receipt',
  number: 'JIH-2026-000123',
  totalMinor: 42000,
  currency: 'CZK',
  language: 'cs',
  testMode: false,
  issuedAt: ISSUED,
  buyer: null,
  snapshot: snapshot(),
  ...overrides,
})

const BUYER = {
  companyName: 'Firma Žluťoučká s.r.o.',
  ico: '12345678',
  dic: 'CZ12345678',
  addressLines: ['Dlouhá 12', '110 00 Praha 1'],
}

const textOf = async (overrides: Partial<BillingPdfInput> = {}) =>
  pdfText(await renderBillingPdf(input(overrides), null))

/** The pure layout (G-P8): what really prints, read back out of the file's own font maps. */
describe('renderBillingPdf', () => {
  it('writes a valid PDF with the seller, the number, the lines, the VAT rows and the cash facts', async () => {
    const pdf = await renderBillingPdf(input(), null)
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(pdf.subarray(-6).toString()).toContain('%%EOF')
    const text = pdfText(pdf)
    for (const printed of [
      'Sportcentrum Jih',
      'Doklad o platbě',
      'JIH-2026-000123',
      'Prodávající',
      'Sportcentrum Jih s.r.o.',
      'Jižní 1234/5',
      'IČO 87654321 · DIČ CZ87654321',
      'Vystaveno: 12. 11. 2026, 17:42',
      'Zaplaceno: hotově',
      'Místo: recepce',
      'Squash · Kurt 2 · čt 12. 11. 2026, 18:00–19:00',
      'Půjčení rakety',
      '370,00 Kč',
      'Sazba DPH',
      '330,36 Kč',
      '39,64 Kč',
      'Celkem',
      '420 Kč',
      'Přijato hotově',
      '500 Kč',
      '80 Kč',
      '+420 500 100 200',
      'Strana 1 z 1',
    ]) {
      expect(text).toContain(printed)
    }
  })

  it('keeps every Czech diacritic extractable, in each of the four font pairs', async () => {
    const pangram = 'Příliš žluťoučký kůň úpěl ďábelské ódy ĎŤŇĚŠČŘŽÝÁÍÉÚŮ'
    for (const fontPairKey of ['manrope', 'outfit_inter', 'sora_source_sans_3', 'fraunces_inter']) {
      const text = await textOf({
        snapshot: snapshot({
          look: { ...snapshot().look, fontPairKey, centreName: pangram },
          company: { ...snapshot().company, legalName: pangram },
        }),
      })
      expect(text).toContain(pangram)
    }
  })

  it('an unknown font pair or a bad accent falls back and still renders', async () => {
    const text = await textOf({
      snapshot: snapshot({ look: { ...snapshot().look, fontPairKey: 'retired', accentColor: 'teal' } }),
    })
    expect(text).toContain('JIH-2026-000123')
  })

  it('a receipt has no buyer block at all', async () => {
    const text = await textOf()
    expect(text).not.toContain('Odběratel')
  })

  it('a non-payer prints no VAT column, table or id, and says so; EUR and the English copy', async () => {
    const text = await textOf({
      language: 'en',
      currency: 'EUR',
      totalMinor: 1850,
      number: 'SEV-2026-000047',
      snapshot: snapshot({
        company: {
          legalName: 'Sportcentrum Sever s.r.o.',
          ico: '44556677',
          dic: null,
          addressLines: ['Severná 8'],
          vatPayer: false,
        },
        look: { ...snapshot().look, centreName: 'Sportcentrum Sever', email: null },
        tender: 'card_terminal',
        tenderedMinor: null,
        changeMinor: null,
        lines: [
          line({ amountMinor: 1600, vatRateBp: null }),
          line({ kind: 'add_on', label: 'Racket hire', amountMinor: 250, vatRateBp: null, bookingId: null }),
        ],
        vatBreakdown: [],
      }),
    })
    expect(text).toContain('Payment receipt')
    expect(text).toContain('Not a VAT payer')
    expect(text).toContain('Paid: by card terminal')
    expect(text).toContain('Thu 12 Nov 2026, 18:00–19:00')
    expect(text).toContain('€16.00')
    expect(text).toContain('€18.50')
    expect(text).toContain('Page 1 of 1')
    expect(text).not.toContain('VAT rate')
    expect(text).not.toContain('VAT ID')
    expect(text).not.toMatch(/\b12 %/)
  })

  it('a test document carries the watermark and the mode, a live one neither', async () => {
    const test = await textOf({
      testMode: true,
      number: 'TEST-1a2b3c4d',
      snapshot: snapshot({ tender: 'gateway', tenderedMinor: null, changeMinor: null }),
    })
    expect(test).toContain('TESTOVACÍ DOKLAD')
    expect(test).toContain('Režim: testovací')
    expect(test).toContain('Zaplaceno: online přes Comgate')
    expect(test).not.toContain('Místo')
    expect(await textOf()).not.toContain('TESTOVACÍ DOKLAD')
  })

  it('rounding shows as its own lines, the order settled to the haléř (P13)', async () => {
    const text = await textOf({
      totalMinor: 4600,
      snapshot: snapshot({
        lines: [line({ kind: 'cancellation_fee', label: 'Storno poplatek 25 %', amountMinor: 4625 })],
        vatBreakdown: [{ rateBp: 1200, grossMinor: 4625, vatMinor: 496 }],
        roundingMinor: -25,
        tenderedMinor: 5000,
        changeMinor: 400,
      }),
    })
    expect(text).toContain('Storno poplatek 25 % · Squash · Kurt 2 · čt 12. 11. 2026, 18:00')
    expect(text).toContain('Součet')
    expect(text).toContain('46,25 Kč')
    expect(text).toContain('Zaokrouhlení')
    expect(text).toContain('−0,25 Kč')
    expect(text).toContain('46 Kč')
  })

  it('an invoice prints the buyer as typed, what it refers to and that nothing is left to pay', async () => {
    const text = await textOf({
      kind: 'invoice',
      number: 'F2026-0033',
      buyer: BUYER,
      snapshot: snapshot({ originalNumber: 'JIH-2026-000123', tenderedMinor: null, changeMinor: null }),
    })
    for (const printed of [
      'Faktura',
      'Odběratel',
      'Firma Žluťoučká s.r.o.',
      'Dlouhá 12',
      'IČO 12345678 · DIČ CZ12345678',
      'Vystaveno 12. 11. 2026 · hotově · k dokladu JIH-2026-000123',
      'Datum platby: 12. 11. 2026',
      'Uhrazeno',
      'Zbývá uhradit',
      '0 Kč',
    ]) {
      expect(text).toContain(printed)
    }
  })

  it('a credit note is negative, names its original, where the money went and why', async () => {
    const text = await textOf({
      kind: 'credit_note',
      number: 'O2026-0007',
      totalMinor: 40000,
      snapshot: snapshot({
        tender: null,
        tenderedMinor: null,
        changeMinor: null,
        paidAt: null,
        originalNumber: 'JIH-2026-000123',
        refund: { target: 'credit', reason: 'closure' },
        lines: [line({ amountMinor: 40000 })],
        vatBreakdown: [{ rateBp: 1200, grossMinor: 40000, vatMinor: 4286 }],
      }),
    })
    for (const printed of [
      'Opravný doklad',
      'K dokladu: JIH-2026-000123',
      'Vráceno: na kredit',
      'Důvod: uzavírka',
      '−400,00 Kč',
      '−357,14 Kč',
      '−42,86 Kč',
      '−400 Kč',
    ]) {
      expect(text).toContain(printed)
    }
  })

  it('a gateway credit note with a buyer says the gateway accepted the request, never that it was returned', async () => {
    const text = await textOf({
      kind: 'credit_note',
      number: 'O2026-0008',
      totalMinor: 12000,
      buyer: BUYER,
      snapshot: snapshot({
        tender: 'gateway',
        tenderedMinor: null,
        changeMinor: null,
        paidAt: null,
        originalNumber: 'F2026-0033',
        refund: { target: 'original_method', reason: 'service_problem' },
        lines: [line({ amountMinor: 12000 })],
        vatBreakdown: [{ rateBp: 1200, grossMinor: 12000, vatMinor: 1286 }],
      }),
    })
    expect(text).toContain(
      'Vystaveno 12. 11. 2026 · k dokladu F2026-0033 · platební brána přijala žádost o vrácení · důvod: problém se službou',
    )
    expect(text).not.toContain('Vráceno')
    expect(text).toContain('Firma Žluťoučká s.r.o.')
  })

  it('a top-up line and a payout line say what they are, in both languages', async () => {
    const lineOf = (kind: 'credit_top_up' | 'credit_payout') =>
      line({
        kind,
        bookingId: null,
        activityName: null,
        resourceName: null,
        startsAt: null,
        endsAt: null,
        vatRateBp: 0,
      })
    const printed = async (kind: 'credit_top_up' | 'credit_payout', language: 'cs' | 'en') =>
      pdfText(
        await renderBillingPdf(
          input({ language, snapshot: snapshot({ lines: [lineOf(kind)], vatBreakdown: [] }) }),
          null,
        ),
      )
    expect(await printed('credit_top_up', 'cs')).toContain('Dobití kreditu')
    expect(await printed('credit_top_up', 'en')).toContain('Credit top-up')
    expect(await printed('credit_payout', 'cs')).toContain('Výplata kreditu')
    expect(await printed('credit_payout', 'en')).toContain('Credit payout')
  })

  it('a long document runs on over pages, each with its footer', async () => {
    const pdf = await renderBillingPdf(
      input({ snapshot: snapshot({ lines: Array.from({ length: 80 }, () => line()) }) }),
      null,
    )
    expect(pdfPages(pdf)).toBe(3)
    const text = pdfText(pdf)
    expect(text).toContain('Strana 1 z 3')
    expect(text).toContain('Strana 3 z 3')
  })
})

describe('documentFileName', () => {
  it('turns a number with a slash into one safe file name', () => {
    expect(documentFileName('F/2026/0033')).toBe('F-2026-0033.pdf')
    expect(documentFileName('JIH-2026-000123')).toBe('JIH-2026-000123.pdf')
    expect(documentFileName('../../evil"\r\nX')).toBe('.-.-evil---X.pdf')
  })
})

describe('retentionUntil', () => {
  it('is the end of the 10th calendar year after the local year of issue, in CZ and SK (§2.13)', () => {
    const iso = (date: Date) => date.toISOString().slice(0, 10)
    expect(iso(retentionUntil('CZ', new Date('2026-06-01T12:00:00.000Z'), PRAGUE))).toBe('2036-12-31')
    expect(iso(retentionUntil('SK', new Date('2026-06-01T12:00:00.000Z'), 'Europe/Bratislava'))).toBe('2036-12-31')
    // 1 January local time, still 2026 in UTC: the new year counts.
    expect(iso(retentionUntil('CZ', new Date('2026-12-31T23:30:00.000Z'), PRAGUE))).toBe('2037-12-31')
  })
})
