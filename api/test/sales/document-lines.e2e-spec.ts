import { documentLines, SourceLine } from '../../src/sales/billing/document-lines'
import { retentionUntil } from '../../src/sales/billing/retention'

const line = (
  amountMinor: number,
  vatRateBp: number,
  extra: Partial<Pick<SourceLine, 'purpose' | 'bookingId' | 'kind' | 'label'>> = {},
): SourceLine => ({
  purpose: 'charge',
  bookingId: 'b1',
  kind: 'court_time',
  label: null,
  amountMinor,
  vatRateBp,
  ...extra,
})

describe('documentLines', () => {
  it('prints a whole payment line by line, with the VAT per rate from the gross', () => {
    const { lines, vatBreakdown } = documentLines(
      [{ purpose: 'charge', bookingId: 'b1', amountMinor: 37000 }],
      [line(32000, 2100), line(5000, 1200, { kind: 'add_on', label: 'Raketa' })],
      true,
    )
    expect(lines.map((printed) => [printed.kind, printed.label, printed.amountMinor, printed.vatRateBp])).toEqual([
      ['court_time', null, 32000, 2100],
      ['add_on', 'Raketa', 5000, 1200],
    ])
    expect(vatBreakdown).toEqual([
      { rateBp: 2100, grossMinor: 32000, vatMinor: 5554 },
      { rateBp: 1200, grossMinor: 5000, vatMinor: 536 },
    ])
  })

  it('splits a partial payment pro rata by the largest remainder, adding up exactly', () => {
    const { lines } = documentLines(
      [{ purpose: 'charge', bookingId: 'b1', amountMinor: 100 }],
      [line(100, 2100), line(100, 2100), line(100, 2100)],
      true,
    )
    expect(lines.map((printed) => printed.amountMinor)).toEqual([34, 33, 33])
  })

  it('gives the rounding to the largest fraction, not to the first line', () => {
    const { lines } = documentLines(
      [{ purpose: 'charge', bookingId: 'b1', amountMinor: 10 }],
      [line(101, 2100), line(102, 2100), line(107, 2100)],
      true,
    )
    expect(lines.map((printed) => printed.amountMinor)).toEqual([3, 3, 4])
  })

  it('keeps a charge and a fee of one booking apart, and folds parts of one share', () => {
    const { lines } = documentLines(
      [
        { purpose: 'charge', bookingId: 'b1', amountMinor: 100 },
        { purpose: 'charge', bookingId: 'b1', amountMinor: 100 },
        { purpose: 'fee', bookingId: 'b1', amountMinor: 50 },
      ],
      [line(200, 2100), line(50, 2100, { purpose: 'fee', kind: 'cancellation_fee' })],
      true,
    )
    expect(lines.map((printed) => [printed.kind, printed.amountMinor])).toEqual([
      ['court_time', 200],
      ['cancellation_fee', 50],
    ])
  })

  it('prints no VAT for a non-payer: an empty breakdown and no rate on a line', () => {
    const { lines, vatBreakdown } = documentLines(
      [{ purpose: 'charge', bookingId: 'b1', amountMinor: 100 }],
      [line(100, 2100)],
      false,
    )
    expect(vatBreakdown).toEqual([])
    expect(lines.map((printed) => printed.vatRateBp)).toEqual([null])
  })

  it('gives no VAT row at rate 0, and a part with no line behind it prints one line (credit design §8.1)', () => {
    const { lines, vatBreakdown } = documentLines(
      [
        { purpose: 'charge', bookingId: null, amountMinor: 500 },
        { purpose: 'charge', bookingId: 'b1', amountMinor: 121 },
      ],
      [line(121, 2100)],
      true,
    )
    expect(lines.map((printed) => [printed.bookingId, printed.amountMinor, printed.vatRateBp])).toEqual([
      [null, 500, 0],
      ['b1', 121, 2100],
    ])
    expect(vatBreakdown).toEqual([{ rateBp: 2100, grossMinor: 121, vatMinor: 21 }])
  })
})

describe('retentionUntil', () => {
  it('is the end of the 10th calendar year after the centre-local year of issue', () => {
    expect(retentionUntil('CZ', new Date('2026-06-01T10:00:00Z'), 'Europe/Prague').toISOString()).toBe(
      '2036-12-31T00:00:00.000Z',
    )
    // 23:30 UTC on 31 December is already the new year in Prague.
    expect(retentionUntil('SK', new Date('2026-12-31T23:30:00Z'), 'Europe/Prague').toISOString()).toBe(
      '2037-12-31T00:00:00.000Z',
    )
  })
})
