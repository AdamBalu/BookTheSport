import { toBuffer } from 'qrcode'

import { Language } from '../../../generated/prisma'
import { derivePalette, readableColour } from '../../site/look/palette'
import { DEFAULT_FONT_PAIR, FontPairEnum } from '../../site/look/site-look.enum'
import { MailCentre, MailContent } from '../notification-source.port'
import { mailPhone } from './mail-format'
import { MailLayout, mailLayoutHtml, mailLayoutText } from './mail-layout'
import { MailMessage } from './mail-sender.port'

export type RenderedMail = Pick<MailMessage, 'html' | 'text' | 'inlineImages'>

/**
 * The QR as a PNG (design §2.5): the raw token at level M, as the web's `QrCode`, in the text colour with its own quiet
 * zone, twice the displayed size for sharp phones. Attached inline by `cid`; never a data URI (Gmail drops them), never
 * a hosted URL (no token in a URL).
 */
export const QR_PNG_OPTIONS = {
  errorCorrectionLevel: 'M',
  type: 'png',
  width: 360,
  margin: 2,
  color: { dark: '#14202BFF', light: '#FFFFFFFF' },
} as const

/** The first family of each pair (`site-look.enum.ts`). No web font is loaded, so most mail apps show the system's. */
const FIRST_FAMILY: Readonly<Record<FontPairEnum, string>> = {
  [FontPairEnum.MANROPE]: 'Manrope',
  [FontPairEnum.OUTFIT_INTER]: 'Outfit',
  [FontPairEnum.SORA_SOURCE_SANS_3]: 'Sora',
  [FontPairEnum.FRAUNCES_INTER]: 'Fraunces',
}

const isFontPair = (key: string): key is FontPairEnum => key in FIRST_FAMILY

const fontOf = ({ fontPairKey }: MailCentre['look']): string =>
  `${FIRST_FAMILY[isFontPair(fontPairKey) ? fontPairKey : DEFAULT_FONT_PAIR]}, system-ui, sans-serif`

/** The light palette as the centre's site shows it: a stored colour that fails R1 reads as its suggestion. */
export const mailPaletteOf = ({ accentColor, secondaryColor }: MailCentre['look']) =>
  derivePalette(readableColour(accentColor, 'accent'), readableColour(secondaryColor, 'secondary')).light

const footerOf = ({ name, contact: { addressLines, phone, email } }: MailCentre): string[] => {
  const reach = [phone === null ? null : mailPhone(phone), email].filter((part) => part !== null).join(' · ')
  return [name, addressLines.join(', '), reach].filter((line) => line.length > 0)
}

/** Design §2.5: the content in the centre's look, with one inline PNG per code. Outside any transaction (ADR-0010). */
export async function renderMail(
  content: MailContent,
  centre: MailCentre,
  palette: MailLayout['palette'],
  language: Language,
): Promise<RenderedMail> {
  const codes = content.codes.map((code, index) => ({ ...code, cid: `qr-${String(index + 1)}@bookthesport` }))
  const layout: MailLayout = {
    language,
    palette,
    font: fontOf(centre.look),
    subject: content.subject,
    centreName: centre.name,
    logoUrl: centre.logoUrl,
    heading: content.heading,
    blocks: content.blocks,
    codes,
    action: content.action,
    caption: content.caption,
    footer: footerOf(centre),
  }
  return {
    html: mailLayoutHtml(layout),
    text: mailLayoutText(layout),
    inlineImages: await Promise.all(
      codes.map(async ({ cid, token }, index) => ({
        cid,
        filename: `qr-${String(index + 1)}.png`,
        contentType: 'image/png',
        content: await toBuffer(token, QR_PNG_OPTIONS),
      })),
    ),
  }
}
