import { join } from 'node:path'
import PDFDocument from 'pdfkit'

import { localPartsOf } from '../../catalogue/availability/local-time'
import { mailDate, mailDay, mailMoney, mailPhone } from '../../notifications/mail/mail-format'
import type { BillingSnapshot, InvoiceBuyer } from '../../sales/billing/billing.service'
import { DEFAULT_FONT_PAIR, FontPairEnum } from '../../site/look/site-look.enum'
import { BILLING_PDF_COPY } from './billing-pdf.copy'

type Language = 'cs' | 'en'
type Currency = 'CZK' | 'EUR'

/** What a stored document prints: its snapshot and the columns beside it, never live data (payments design §2.13). */
export interface BillingPdfInput {
  kind: 'receipt' | 'invoice' | 'credit_note'
  number: string
  totalMinor: number
  currency: Currency
  language: Language
  testMode: boolean
  issuedAt: Date
  buyer: InvoiceBuyer | null
  snapshot: BillingSnapshot
}

const FONT_DIR = join(__dirname, 'fonts')
/** Heading family at 600, body family at 400 and 600 (`scripts/pdf-fonts.py`; Manrope is both of its pair). */
const FACES: Readonly<Record<FontPairEnum, { heading: string; body: string; bold: string }>> = {
  [FontPairEnum.MANROPE]: { heading: 'manrope-600', body: 'manrope-400', bold: 'manrope-600' },
  [FontPairEnum.OUTFIT_INTER]: { heading: 'outfit-600', body: 'inter-400', bold: 'inter-600' },
  [FontPairEnum.SORA_SOURCE_SANS_3]: { heading: 'sora-600', body: 'source-sans-3-400', bold: 'source-sans-3-600' },
  [FontPairEnum.FRAUNCES_INTER]: { heading: 'fraunces-600', body: 'inter-400', bold: 'inter-600' },
}

const PAGE = { width: 595.28, height: 841.89, margin: 48 }
const CONTENT_RIGHT = PAGE.width - PAGE.margin
const CONTENT_WIDTH = CONTENT_RIGHT - PAGE.margin
const FOOTER_Y = PAGE.height - PAGE.margin - 12
const BODY_BOTTOM = FOOTER_Y - 24
/** The neutrals of `docs/design-language.md`, light: a document prints on paper white in both themes (G-P8). */
const INK = { text: '#14202B', muted: '#5B6B79', rule: '#D9E0E6', watermark: '#C8D0D7' }
const SIZE = { heading: 20, title: 14, label: 8.5, body: 9.5, total: 12, watermark: 54 }
const LOGO_BOX: [number, number] = [160, 44]
const COLUMN = { vat: 44, price: 84, half: 240, totalValue: 180 }
const VAT_COLUMN = { rate: 70, money: 88 }
const HEX_COLOUR = /^#[0-9a-fA-F]{6}$/
const MINOR_PER_MAJOR = 100
const BP_PER_PERCENT = 100
const MINUTES_PER_HOUR = 60
const DAY_MINUTES = 1440
const MINUS = '−'
const DOT = ' · '
const FEE_KINDS: readonly string[] = ['cancellation_fee', 'no_show_fee']

type Line = BillingSnapshot['lines'][number]

const isFontPair = (key: string | null): key is FontPairEnum => key !== null && key in FACES

const clock = (minute: number): string =>
  `${String(Math.floor(minute / MINUTES_PER_HOUR))}:${String(minute % MINUTES_PER_HOUR).padStart(2, '0')}`

/** A line's price always has two decimals ("370,00 Kč"); the sign is a true minus. */
const preciseMoney = (minor: number, currency: Currency, language: Language): string => {
  const text = new Intl.NumberFormat(language, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(minor) / MINOR_PER_MAJOR)
  return minor < 0 ? `${MINUS}${text}` : text
}

/** A total drops its decimals when whole ("420 Kč"), as every other figure of the product does. */
const wholeMoney = (minor: number, currency: Currency, language: Language): string =>
  `${minor < 0 ? MINUS : ''}${mailMoney(Math.abs(minor), currency, language)}`

const percent = (rateBp: number): string => `${String(rateBp / BP_PER_PERCENT)} %`

const dateOf = (instant: Date, timezone: string, language: Language): string =>
  mailDate(localPartsOf(instant, timezone).date, language)

const dateTimeOf = (instant: Date, timezone: string, language: Language): string =>
  `${dateOf(instant, timezone, language)}, ${clock(localPartsOf(instant, timezone).minute)}`

/** "čt 12. 11. 2026, 18:00–19:00"; a fee names when the court was, by its start. */
const whenOf = (line: Line, timezone: string, language: Language): string | null => {
  if (line.startsAt === null) return null
  const start = localPartsOf(new Date(line.startsAt), timezone)
  const day = `${mailDay(start.date, language)}, ${clock(start.minute)}`
  if (FEE_KINDS.includes(line.kind) || line.endsAt === null) return day
  const end = localPartsOf(new Date(line.endsAt), timezone)
  const endMinute = end.date === start.date ? end.minute : end.minute + DAY_MINUTES
  return `${day}–${clock(endMinute)}`
}

/** A court time says what and when; a fee adds its name; anything else, as an add-on, is its label. */
const lineText = (line: Line, timezone: string, language: Language): string => {
  const copy = BILLING_PDF_COPY[language]
  const court = [line.activityName, line.resourceName, whenOf(line, timezone, language)].filter(
    (part): part is string => part !== null,
  )
  if (FEE_KINDS.includes(line.kind)) return [line.label ?? copy.fee[line.kind] ?? '', ...court].join(DOT)
  if (line.kind === 'court_time' && court.length > 0) return court.join(DOT)
  if (line.kind === 'credit_payout') return copy.creditPayoutLine
  return line.label ?? copy.fallbackLine
}

/** Where a credit note's money went: a refund to credit has no tender. */
const refundToKey = ({ refund, tender }: BillingSnapshot): string =>
  refund?.target === 'credit' ? 'credit' : (tender ?? 'gateway')

/**
 * One A4 layout for the receipt, the invoice and the credit note (G-P8, TEN-5): the centre's logo or name, its accent on
 * the rule under the header, its font. Pure: it reads only the fonts it embeds, and takes the logo as bytes. A receipt
 * has no buyer, so it cannot print a customer's name.
 */
export function renderBillingPdf(input: BillingPdfInput, logo: Buffer | null): Promise<Buffer> {
  const { snapshot, language, number, kind, testMode, issuedAt } = input
  const { timezone, look, company } = snapshot
  const copy = BILLING_PDF_COPY[language]
  const faces = FACES[isFontPair(look.fontPairKey) ? look.fontPairKey : DEFAULT_FONT_PAIR]
  const doc = new PDFDocument({
    size: 'A4',
    margin: PAGE.margin,
    bufferPages: true,
    info: { Title: number, Creator: look.centreName, CreationDate: issuedAt },
  })
  const chunks: Buffer[] = []
  doc.on('data', (chunk: Buffer) => chunks.push(chunk))
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => {
      resolve(Buffer.concat(chunks))
    })
    doc.on('error', reject)
  })
  const fontFile = (face: string): string => join(FONT_DIR, `${face}.ttf`)
  const body = (bold = false, size = SIZE.body) => doc.font(fontFile(bold ? faces.bold : faces.body)).fontSize(size)
  const money = (minor: number) => preciseMoney(minor, input.currency, language)
  const whole = (minor: number) => wholeMoney(minor, input.currency, language)
  const sign = kind === 'credit_note' ? -1 : 1
  const reasonText = snapshot.refund ? (copy.refundReason[snapshot.refund.reason] ?? '') : ''
  const refundToText = copy.refundTo[refundToKey(snapshot)] ?? ''
  const tenderText = snapshot.tender === null ? null : (copy.tender[snapshot.tender] ?? '')

  /** Stays above the footer: a long document continues on the next page. */
  const ensureRoom = (height: number): void => {
    if (doc.y + height > BODY_BOTTOM) doc.addPage()
  }

  const drawHeader = (): void => {
    const top = PAGE.margin
    if (logo === null) {
      doc
        .font(fontFile(faces.heading))
        .fontSize(SIZE.heading)
        .fillColor(INK.text)
        .text(look.centreName, PAGE.margin, top, { width: COLUMN.half, lineBreak: false })
    } else {
      doc.image(logo, PAGE.margin, top, { fit: LOGO_BOX })
    }
    doc
      .font(fontFile(faces.heading))
      .fontSize(SIZE.title)
      .fillColor(INK.text)
      .text(copy.title[kind], PAGE.margin, top, { width: CONTENT_WIDTH, align: 'right' })
    body(false, SIZE.body + 1)
      .fillColor(INK.muted)
      .text(number, PAGE.margin, doc.y, { width: CONTENT_WIDTH, align: 'right' })
    const ruleY = top + LOGO_BOX[1] + 8
    doc
      .moveTo(PAGE.margin, ruleY)
      .lineTo(CONTENT_RIGHT, ruleY)
      .lineWidth(2)
      .strokeColor(look.accentColor !== null && HEX_COLOUR.test(look.accentColor) ? look.accentColor : INK.text)
      .stroke()
    doc.y = ruleY + 16
  }

  /** A labelled block of lines; answers where it ended. */
  const drawBlock = (x: number, y: number, label: string, lines: readonly string[], firstBold: boolean): number => {
    body(true, SIZE.label).fillColor(INK.muted).text(label, x, y, { width: COLUMN.half })
    lines.forEach((line, index) => {
      body(firstBold && index === 0)
        .fillColor(INK.text)
        .text(line, x, doc.y, { width: COLUMN.half })
    })
    return doc.y
  }

  const sellerLines = (): string[] => {
    const ids = [
      ...(company.ico === null ? [] : [`${copy.companyId} ${company.ico}`]),
      ...(company.dic === null || !company.vatPayer ? [] : [`${copy.vatId} ${company.dic}`]),
    ]
    return [
      company.legalName,
      ...company.addressLines,
      ...(ids.length > 0 ? [ids.join(DOT)] : []),
      ...(company.vatPayer ? [] : [copy.notVatPayer]),
    ]
  }

  const buyerLines = ({ companyName, addressLines, ico, dic }: InvoiceBuyer): string[] => [
    companyName,
    ...addressLines,
    [`${copy.companyId} ${ico}`, ...(dic === null ? [] : [`${copy.vatId} ${dic}`])].join(DOT),
  ]

  /** The facts beside the seller, when the right column has no buyer to hold. */
  const detailLines = (): string[] => {
    const issued = `${copy.issued}: ${dateTimeOf(issuedAt, timezone, language)}`
    if (kind === 'credit_note')
      return [
        issued,
        ...(snapshot.originalNumber === null ? [] : [`${copy.refersTo}: ${snapshot.originalNumber}`]),
        `${copy.returned}: ${refundToText}`,
        ...(snapshot.refund ? [`${copy.reason}: ${reasonText}`] : []),
      ]
    return [
      issued,
      ...(tenderText === null ? [] : [`${copy.paid}: ${tenderText}`]),
      ...(snapshot.tender === 'cash' || snapshot.tender === 'card_terminal'
        ? [`${copy.place}: ${copy.reception}`]
        : []),
      ...(testMode ? [`${copy.mode}: ${copy.testMode}`] : []),
    ]
  }

  /** With a buyer the right column is theirs, so the facts run as one line under the parties. */
  const factLine = (): string => {
    const issued = `${copy.issued} ${dateOf(issuedAt, timezone, language)}`
    const refersTo =
      snapshot.originalNumber === null ? [] : [`${copy.refersTo.toLowerCase()} ${snapshot.originalNumber}`]
    if (kind === 'credit_note') {
      const toGateway = snapshot.tender === 'gateway' && snapshot.refund?.target !== 'credit'
      return [
        issued,
        ...refersTo,
        toGateway ? copy.gatewayAccepted : `${copy.returned.toLowerCase()} ${refundToText}`,
        ...(snapshot.refund ? [`${copy.reason.toLowerCase()}: ${reasonText}`] : []),
      ].join(DOT)
    }
    return [
      issued,
      ...(snapshot.paidAt === null ? [] : [`${copy.paidOn} ${dateOf(new Date(snapshot.paidAt), timezone, language)}`]),
      ...(tenderText === null ? [] : [tenderText]),
      ...refersTo,
    ].join(DOT)
  }

  const drawParties = (): void => {
    const top = doc.y
    const right = PAGE.margin + COLUMN.half + 16
    const sellerEnd = drawBlock(PAGE.margin, top, copy.seller, sellerLines(), true)
    const otherEnd = input.buyer
      ? drawBlock(right, top, copy.buyer, buyerLines(input.buyer), true)
      : drawBlock(right, top, copy.details, detailLines(), false)
    doc.y = Math.max(sellerEnd, otherEnd) + 14
    if (input.buyer) {
      body().fillColor(INK.muted).text(factLine(), PAGE.margin, doc.y, { width: CONTENT_WIDTH })
      doc.y += 12
    }
  }

  const drawLines = (): void => {
    const priceX = CONTENT_RIGHT - COLUMN.price
    const vatX = priceX - COLUMN.vat
    const textWidth = (company.vatPayer ? vatX : priceX) - PAGE.margin - 8
    const row = (text: string, vat: string, price: string, head: boolean): void => {
      body(head, head ? SIZE.label : SIZE.body)
      const height = doc.heightOfString(text, { width: textWidth }) + 6
      ensureRoom(height)
      const y = doc.y + 3
      doc.fillColor(head ? INK.muted : INK.text).text(text, PAGE.margin, y, { width: textWidth })
      if (company.vatPayer) doc.text(vat, vatX, y, { width: COLUMN.vat, align: 'right', lineBreak: false })
      doc.text(price, priceX, y, { width: COLUMN.price, align: 'right', lineBreak: false })
      doc.y = y + height - 3
      doc.moveTo(PAGE.margin, doc.y).lineTo(CONTENT_RIGHT, doc.y).lineWidth(0.5).strokeColor(INK.rule).stroke()
    }
    row(copy.item, copy.vat, copy.price, true)
    for (const line of snapshot.lines) {
      const vat = line.vatRateBp === null ? '' : percent(line.vatRateBp)
      row(lineText(line, timezone, language), vat, money(sign * line.amountMinor), false)
    }
    doc.y += 12
  }

  const drawVat = (): void => {
    if (snapshot.vatBreakdown.length === 0) return
    const moneyX = (index: number) => CONTENT_RIGHT - VAT_COLUMN.money * (3 - index)
    const row = (cells: readonly [string, string, string, string], head: boolean): void => {
      ensureRoom(18)
      const y = doc.y + 3
      body(head, head ? SIZE.label : SIZE.body).fillColor(head ? INK.muted : INK.text)
      doc.text(cells[0], moneyX(0) - VAT_COLUMN.rate, y, { width: VAT_COLUMN.rate, lineBreak: false })
      doc.text(cells[1], moneyX(0), y, { width: VAT_COLUMN.money, align: 'right', lineBreak: false })
      doc.text(cells[2], moneyX(1), y, { width: VAT_COLUMN.money, align: 'right', lineBreak: false })
      doc.text(cells[3], moneyX(2), y, { width: VAT_COLUMN.money, align: 'right', lineBreak: false })
      doc.y = y + 15
    }
    row([copy.vatRate, copy.vatBase, copy.vatAmount, copy.gross], true)
    for (const { rateBp, grossMinor, vatMinor } of snapshot.vatBreakdown) {
      const cells = [money(sign * (grossMinor - vatMinor)), money(sign * vatMinor), money(sign * grossMinor)] as const
      row([percent(rateBp), ...cells], false)
    }
    doc.y += 10
  }

  const drawTotals = (): void => {
    const valueX = CONTENT_RIGHT - COLUMN.totalValue
    const pair = (label: string, value: string, strong = false): void => {
      ensureRoom(20)
      const y = doc.y
      const size = strong ? SIZE.total : SIZE.body
      body(strong, size)
        .fillColor(strong ? INK.text : INK.muted)
        .text(label, PAGE.margin, y, { width: valueX - PAGE.margin - 12, align: 'right', lineBreak: false })
      body(strong, size)
        .fillColor(INK.text)
        .text(value, valueX, y, { width: COLUMN.totalValue, align: 'right', lineBreak: false })
      doc.y = y + size + 7
    }
    if (snapshot.roundingMinor !== 0) {
      pair(copy.subtotal, money(sign * (input.totalMinor - snapshot.roundingMinor)))
      pair(copy.rounding, money(sign * snapshot.roundingMinor))
    }
    pair(copy.total, whole(sign * input.totalMinor), true)
    if (kind === 'invoice') {
      pair(copy.settled, whole(input.totalMinor))
      pair(copy.remaining, whole(0))
    }
    if (kind === 'receipt' && snapshot.tenderedMinor !== null) {
      pair(copy.tendered, whole(snapshot.tenderedMinor))
      if (snapshot.changeMinor !== null && snapshot.changeMinor > 0) pair(copy.change, whole(snapshot.changeMinor))
    }
  }

  /** Every page, after the content: its footer, and across a test document the watermark. */
  const drawPageFurniture = (): void => {
    const { start, count } = doc.bufferedPageRange()
    const footer = [
      look.centreName,
      ...(look.phone === null ? [] : [mailPhone(look.phone)]),
      ...(look.email === null ? [] : [look.email]),
    ].join(DOT)
    for (let index = start; index < start + count; index += 1) {
      doc.switchToPage(index)
      // pdfkit starts a new page for text below the bottom margin, where the footer sits on purpose.
      doc.page.margins.bottom = 0
      body(false, SIZE.label)
        .fillColor(INK.muted)
        .text(footer, PAGE.margin, FOOTER_Y, { lineBreak: false })
        .text(copy.page(index - start + 1, count), PAGE.margin, FOOTER_Y, {
          width: CONTENT_WIDTH,
          align: 'right',
          lineBreak: false,
        })
      if (testMode) {
        doc.save()
        doc.rotate(-35, { origin: [PAGE.width / 2, PAGE.height / 2] })
        body(true, SIZE.watermark)
          .fillColor(INK.watermark)
          .fillOpacity(0.45)
          .text(copy.watermark, 0, PAGE.height / 2 - SIZE.watermark / 2, {
            width: PAGE.width,
            align: 'center',
            lineBreak: false,
          })
        doc.restore()
      }
    }
  }

  drawHeader()
  drawParties()
  drawLines()
  drawVat()
  drawTotals()
  drawPageFurniture()
  doc.end()
  return finished
}
