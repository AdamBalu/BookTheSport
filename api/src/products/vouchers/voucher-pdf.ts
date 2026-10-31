import PDFDocument from 'pdfkit'

import { Currency, Language } from '../../../generated/prisma'
import { LocalDate } from '../../catalogue/availability/local-time'
import { pdfFacesOf, pdfFontFile } from '../../documents/pdf-fonts'
import { mailDate, mailMoney, mailPhone } from '../../notifications/mail/mail-format'
import { BASE_DESIGN } from '../../site/look/base-design'
import { derivePalette } from '../../site/look/palette'
import { printedVoucherCode } from './voucher-code'

export interface VoucherPdfInput {
  code: string
  valueMinor: number
  currency: Currency
  validUntil: LocalDate | null
  language: Language
  testMode: boolean
  issuedAt: Date
  look: {
    centreName: string
    accentColor: string | null
    fontPairKey: string | null
    phone: string | null
    email: string | null
  }
}

interface VoucherCopy {
  title: string
  value: string
  code: string
  validUntil: (date: string) => string
  howTo: string
  watermark: string
}

/**
 * Passes design §13.3, binding: no "non-refundable" and no promise about what happens at expiry, until the lawyer
 * answers (§19 L2). No buyer's or recipient's name, ever: whoever has the code can spend it.
 */
const COPY: Readonly<Record<Language, VoucherCopy>> = {
  cs: {
    title: 'Dárkový poukaz',
    value: 'Hodnota',
    code: 'Kód poukazu',
    validUntil: (date) => `Platí do ${date}`,
    howTo: 'Uplatníte při platbě rezervace online nebo na recepci.',
    watermark: 'TESTOVACÍ POUKAZ',
  },
  en: {
    title: 'Gift voucher',
    value: 'Value',
    code: 'Voucher code',
    validUntil: (date) => `Valid until ${date}`,
    howTo: 'Redeem it when paying for a booking online or at the desk.',
    watermark: 'TEST VOUCHER',
  },
}

/** G-V13, in points: `.pd-page`, `.pd-head`, `.pv-v` of the drawing. */
const PAGE = { width: 595.28, height: 841.89, margin: 44, bottom: 36 }
const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin
const CENTRE_X = PAGE.width / 2
const LOGO_BOX: [number, number] = [160, 40]
const LOGO_GAP = 8
const TITLE_WIDTH = 220
const RULE_PADDING = 18
const BLOCK = { top: 86, gap: 28, labelGap: 6, termsGap: 4 }
const PILL = { paddingX: 22, paddingY: 14, radius: 12, spacing: 1.44 }
const SIZE = { brand: 15, title: 20, label: 10, value: 48, code: 24, terms: 13, footer: 10, watermark: 64 }
const FOOTER_GAP = 12
const WATERMARK = { angle: -32, opacity: 0.12 }
/** The light neutrals of `docs/design-language.md`: a voucher prints on paper white in every theme. */
const INK = { text: '#14202B', muted: '#5B6B7A', rule: '#E3E8ED', danger: '#C2413A' }
const HEX_COLOUR = /^#[0-9a-fA-F]{6}$/
const DOT = ' · '

/**
 * G-V13: one A4 page in the centre's look (TEN-5). Pure: it reads only the fonts it embeds and takes the logo as bytes.
 * The code is printed here and nowhere else; the document's metadata does not name it.
 */
export function renderVoucherPdf(input: VoucherPdfInput, logo: Buffer | null): Promise<Buffer> {
  const { code, look, language } = input
  const copy = COPY[language]
  const faces = pdfFacesOf(look.fontPairKey)
  const accent =
    look.accentColor !== null && HEX_COLOUR.test(look.accentColor) ? look.accentColor : BASE_DESIGN.light.accent
  const palette = derivePalette(accent, accent).light
  const doc = new PDFDocument({
    size: 'A4',
    margin: PAGE.margin,
    info: { Title: copy.title, Creator: look.centreName, CreationDate: input.issuedAt },
  })
  const chunks: Buffer[] = []
  doc.on('data', (chunk: Buffer) => chunks.push(chunk))
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => {
      resolve(Buffer.concat(chunks))
    })
    doc.on('error', reject)
  })
  // pdfkit starts a new page for text below the bottom margin, where the footer sits on purpose.
  doc.page.margins.bottom = 0
  const face = (name: string, size: number, colour: string) =>
    doc.font(pdfFontFile(name)).fontSize(size).fillColor(colour)
  const centred = (text: string, y: number): void => {
    doc.text(text, PAGE.margin, y, { width: CONTENT_WIDTH, align: 'center' })
  }
  const rule = (y: number, width: number, colour: string): void => {
    doc
      .moveTo(PAGE.margin, y)
      .lineTo(PAGE.width - PAGE.margin, y)
      .lineWidth(width)
      .strokeColor(colour)
      .stroke()
  }

  /** Logo and name on the left, the title on the right, the accent's rule under both. Answers where the rule is. */
  const drawHead = (): number => {
    const nameY = logo === null ? PAGE.margin : PAGE.margin + LOGO_BOX[1] + LOGO_GAP
    if (logo !== null) doc.image(logo, PAGE.margin, PAGE.margin, { fit: LOGO_BOX })
    face(faces.bold, SIZE.brand, INK.text).text(look.centreName, PAGE.margin, nameY, {
      width: CONTENT_WIDTH - TITLE_WIDTH,
    })
    const nameEnd = doc.y
    face(faces.heading, SIZE.title, INK.text).text(copy.title, PAGE.margin, PAGE.margin, {
      width: CONTENT_WIDTH,
      align: 'right',
    })
    const ruleY = Math.max(nameEnd, doc.y) + RULE_PADDING
    rule(ruleY, 2, palette.accent)
    return ruleY
  }

  /** The value, the code on the accent's tint, then the date (when there is one) and how to use it. */
  const drawVoucher = (top: number): void => {
    face(faces.bold, SIZE.label, INK.muted)
    centred(copy.value, top + BLOCK.top)
    face(faces.bold, SIZE.value, INK.text)
    centred(mailMoney(input.valueMinor, input.currency, language), doc.y + BLOCK.labelGap)
    face(faces.bold, SIZE.label, INK.muted)
    centred(copy.code, doc.y + BLOCK.gap)
    const pillY = doc.y + BLOCK.labelGap

    const printed = printedVoucherCode(code)
    face(faces.bold, SIZE.code, INK.text)
    const textWidth = doc.widthOfString(printed, { characterSpacing: PILL.spacing })
    const pillWidth = textWidth + 2 * PILL.paddingX
    const pillHeight = doc.currentLineHeight() + 2 * PILL.paddingY
    doc.roundedRect(CENTRE_X - pillWidth / 2, pillY, pillWidth, pillHeight, PILL.radius).fill(palette.accentTint)
    face(faces.bold, SIZE.code, INK.text).text(printed, CENTRE_X - textWidth / 2, pillY + PILL.paddingY, {
      lineBreak: false,
      characterSpacing: PILL.spacing,
    })

    let y = pillY + pillHeight + BLOCK.gap
    if (input.validUntil !== null) {
      face(faces.bold, SIZE.terms, INK.text)
      centred(copy.validUntil(mailDate(input.validUntil, language)), y)
      y = doc.y + BLOCK.termsGap
    }
    face(faces.body, SIZE.terms, INK.text)
    centred(copy.howTo, y)
  }

  const drawFooter = (): void => {
    const y = PAGE.height - PAGE.bottom - SIZE.footer - FOOTER_GAP
    rule(y, 1, INK.rule)
    const footer = [
      look.centreName,
      ...(look.phone === null ? [] : [mailPhone(look.phone)]),
      ...(look.email === null ? [] : [look.email]),
    ].join(DOT)
    face(faces.body, SIZE.footer, INK.muted).text(footer, PAGE.margin, y + FOOTER_GAP, {
      width: CONTENT_WIDTH,
      lineBreak: false,
    })
  }

  const drawWatermark = (): void => {
    face(faces.bold, SIZE.watermark, INK.danger)
    const width = doc.widthOfString(copy.watermark)
    doc.save()
    doc.rotate(WATERMARK.angle, { origin: [CENTRE_X, PAGE.height / 2] })
    doc
      .fillOpacity(WATERMARK.opacity)
      .text(copy.watermark, CENTRE_X - width / 2, PAGE.height / 2 - SIZE.watermark / 2, { lineBreak: false })
    doc.restore()
  }

  drawVoucher(drawHead())
  drawFooter()
  if (input.testMode) drawWatermark()
  doc.end()
  return finished
}
