import { html } from './mail-html'

/**
 * The base tokens of `docs/design-language.md` §7 the layout uses, light scheme only (notifications design §2.5). An
 * e2e spec parses §7 and asserts equality, so this copy cannot drift.
 */
export const MAIL_TOKENS = {
  canvas: '#F7F9FB',
  surface: '#FFFFFF',
  text: '#14202B',
  textMuted: '#5B6B7A',
  border: '#E3E8ED',
  shadow: '0 1px 2px rgba(20,32,43,.06)',
} as const

type LayoutBlock =
  { kind: 'text'; text: string } | { kind: 'court'; label: string | null; title: string; when: string; past: boolean }

export interface MailLayout {
  language: string
  /** The accent and its text, from the centre's palette (rule R1). */
  palette: { accent: string; onAccent: string }
  /** The centre's first family plus the system stack; no web font is loaded. */
  font: string
  subject: string
  centreName: string
  logoUrl: string | null
  heading: string
  blocks: readonly LayoutBlock[]
  codes: readonly { caption: string; alt: string; cid: string }[]
  action: { label: string; href: string } | null
  caption: string | null
  /** The centre's name and contact lines. */
  footer: readonly string[]
}

const CAPTION = `font-size:13px;line-height:1.4;color:${MAIL_TOKENS.textMuted}`
const CARD_TITLE = 'font-size:18px;font-weight:700;line-height:1.3'
const LABEL = 'font-size:15px;font-weight:600;line-height:1.4'
const PARAGRAPH = 'margin:0;overflow-wrap:anywhere'
const SECTION_PX = 20
const GAP_PX = 10

/** One court: "Squash · Kurt 2" over its time. `past` is the moved e-mail's old time, smaller and muted. */
const courtBlock = ({ label, title, when, past }: Extract<LayoutBlock, { kind: 'court' }>) =>
  html` ${label === null ? '' : html`<p style="${PARAGRAPH};${CAPTION}">${label}</p>`}
    <p style="${PARAGRAPH};${past ? LABEL : CARD_TITLE}">${title}</p>
    <p style="${PARAGRAPH};font-variant-numeric:tabular-nums${past ? `;color:${MAIL_TOKENS.textMuted}` : ''}">
      ${when}
    </p>`

/** A cell keeps its width, so two codes sit side by side at 600 px and wrap on a phone, with no media query. */
const codesBlock = (codes: MailLayout['codes']) =>
  html` <div style="font-size:0;text-align:center">
    ${codes.map(
      ({ caption, alt, cid }) =>
        html`<div
          style="display:inline-block;box-sizing:border-box;width:240px;max-width:100%;vertical-align:top;padding:0 8px ${SECTION_PX}px;font-size:16px"
        >
          <img
            src="cid:${cid}"
            width="180"
            height="180"
            alt="${alt}"
            style="display:block;margin:0 auto ${GAP_PX}px;border:0"
          />
          <p style="${PARAGRAPH};${CAPTION}">${caption}</p>
        </div>`,
    )}
  </div>`

const actionBlock = ({ label, href }: NonNullable<MailLayout['action']>, { accent, onAccent }: MailLayout['palette']) =>
  html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
    <tr>
      <td align="center" bgcolor="${accent}" style="border-radius:16px;background-color:${accent}">
        <a
          href="${href}"
          style="display:block;min-height:52px;line-height:52px;border-radius:16px;color:${onAccent};font-size:16px;font-weight:700;text-align:center;text-decoration:none"
          >${label}</a
        >
      </td>
    </tr>
  </table>`

/** The card's rows in order, each with the space above it: a section, a gap between courts, none after the codes. */
function cardRows({ heading, blocks, codes, action, caption, palette }: MailLayout) {
  const rows = [
    {
      kind: 'heading',
      markup: html`<h1
        style="margin:0;font-size:22px;font-weight:700;line-height:1.25;letter-spacing:-.01em;overflow-wrap:anywhere"
      >
        ${heading}
      </h1>`,
    },
    ...blocks.map((block) => ({
      kind: block.kind,
      markup: block.kind === 'text' ? html`<p style="${PARAGRAPH}">${block.text}</p>` : courtBlock(block),
    })),
    ...(codes.length > 0 ? [{ kind: 'codes', markup: codesBlock(codes) }] : []),
    ...(action ? [{ kind: 'action', markup: actionBlock(action, palette) }] : []),
    ...(caption === null ? [] : [{ kind: 'caption', markup: html`<p style="${PARAGRAPH};${CAPTION}">${caption}</p>` }]),
  ]
  return rows.map(({ kind, markup }, index) => {
    const above = rows[index - 1]?.kind
    const space =
      above === undefined || above === 'codes' ? 0 : above === 'court' && kind === 'court' ? GAP_PX : SECTION_PX
    return html`<tr>
      <td style="padding:${space}px 0 0">${markup}</td>
    </tr>`
  })
}

/** Design §2.5, frames G-N3–G-N5: one table layout with inline styles: a logo or name, the card, the contact lines. */
export function mailLayoutHtml(layout: MailLayout): string {
  const { language, font, subject, centreName, logoUrl, footer } = layout
  return html`<!doctype html>
    <html lang="${language}">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light" />
        <meta name="supported-color-schemes" content="light" />
        <title>${subject}</title>
      </head>
      <body
        style="margin:0;padding:0;background-color:${MAIL_TOKENS.canvas};color:${MAIL_TOKENS.text};color-scheme:light;font-family:${font};font-size:16px;line-height:1.5"
      >
        <table
          role="presentation"
          width="100%"
          cellpadding="0"
          cellspacing="0"
          border="0"
          bgcolor="${MAIL_TOKENS.canvas}"
          style="background-color:${MAIL_TOKENS.canvas}"
        >
          <tr>
            <td align="center">
              <table
                role="presentation"
                width="100%"
                cellpadding="0"
                cellspacing="0"
                border="0"
                style="width:100%;max-width:600px;color:${MAIL_TOKENS.text};font-family:${font};font-size:16px;line-height:1.5;text-align:left"
              >
                <tr>
                  <td style="padding:${SECTION_PX}px 16px 0">
                    ${
                      logoUrl === null
                        ? html`<p style="${PARAGRAPH};${CARD_TITLE}">${centreName}</p>`
                        : html`<img
                            src="${logoUrl}"
                            height="44"
                            alt="${centreName}"
                            style="display:block;height:44px;width:auto;max-width:100%;border:0"
                          />`
                    }
                  </td>
                </tr>
                <tr>
                  <td style="padding:${SECTION_PX}px 16px 0">
                    <table
                      role="presentation"
                      width="100%"
                      cellpadding="0"
                      cellspacing="0"
                      border="0"
                      bgcolor="${MAIL_TOKENS.surface}"
                      style="background-color:${MAIL_TOKENS.surface};border-radius:16px;box-shadow:0 0 0 1px ${MAIL_TOKENS.border},${MAIL_TOKENS.shadow}"
                    >
                      <tr>
                        <td style="padding:16px">
                          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                            ${cardRows(layout)}
                          </table>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td style="padding:${SECTION_PX}px 32px;${CAPTION}">
                    ${footer.map((line) => html`<div style="overflow-wrap:anywhere">${line}</div>`)}
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>`.value
}

/** The text part: everything the HTML says, with no QR (the action points to where the codes are, design §2.5). */
export function mailLayoutText({ heading, blocks, action, caption, footer }: MailLayout): string {
  return [
    heading,
    ...blocks.map((block) =>
      block.kind === 'text'
        ? block.text
        : [...(block.label === null ? [] : [block.label]), block.title, block.when].join('\n'),
    ),
    ...(action ? [`${action.label}: ${action.href}`] : []),
    ...(caption === null ? [] : [caption]),
    footer.join('\n'),
  ].join('\n\n')
}
