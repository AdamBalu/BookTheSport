import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTransport } from 'nodemailer'

import { composeMail } from '../../src/notifications/mail/compose-mail'
import { mailDate, mailDay, mailMoney, mailPhone } from '../../src/notifications/mail/mail-format'
import { html } from '../../src/notifications/mail/mail-html'
import { MAIL_TOKENS } from '../../src/notifications/mail/mail-layout'
import { mailPaletteOf, renderMail } from '../../src/notifications/mail/render-mail'
import { nodemailerMailOf } from '../../src/notifications/mail/smtp-mail-sender'
import { MailCentre, MailContent } from '../../src/notifications/notification-source.port'
import { checkColour, derivePalette } from '../../src/site/look/palette'

const SCRIPT = '<script>alert(1)</script>'

const CENTRE: MailCentre = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  slug: 'jih',
  name: 'Sportcentrum Jih',
  timezone: 'Europe/Prague',
  currency: 'CZK',
  origin: 'http://jih.localhost:5173',
  logoUrl: 'http://jih.localhost:5173/api/files/019a0000-0000-7000-8000-000000000009',
  contact: {
    phone: '+420500100200',
    email: 'recepce@sportcentrum-jih.cz',
    addressLines: ['Jižní 1234/5', '639 00 Brno'],
  },
  look: { accentColor: '#0F7C6E', secondaryColor: '#F2C14E', fontPairKey: 'manrope' },
}

const SEVER: MailCentre = {
  ...CENTRE,
  slug: 'sever',
  name: 'Sportcentrum Sever',
  logoUrl: null,
  contact: { phone: null, email: null, addressLines: [] },
  look: { accentColor: '#F5D547', secondaryColor: '#1D4ED8', fontPairKey: 'outfit_inter' },
}

const CONTENT: MailContent = {
  subject: 'Rezervace potvrzena: Squash, čt 12. 11. 2026, 18:00',
  heading: 'Rezervace je potvrzená',
  blocks: [
    { kind: 'text', text: 'Dobrý den,' },
    { kind: 'court', label: null, title: 'Squash · Kurt 2', when: 'čt 12. 11. 2026, 18:00–19:00', past: false },
    { kind: 'court', label: null, title: 'Squash · Kurt 3', when: 'čt 12. 11. 2026, 18:00–19:00', past: false },
  ],
  action: { label: 'Moje rezervace', href: 'http://jih.localhost:5173/bookings' },
  codes: [
    { caption: 'Kód rezervace · Kurt 2', alt: 'QR kód rezervace · Kurt 2', token: 'token-of-court-two' },
    { caption: 'Kód rezervace · Kurt 3', alt: 'QR kód rezervace · Kurt 3', token: 'token-of-court-three' },
  ],
  attachments: [],
  documents: [],
  caption: 'Připomínky můžete vypnout v profilu.',
}

const render = (centre: MailCentre = CENTRE, content: MailContent = CONTENT) =>
  renderMail(content, centre, mailPaletteOf(centre.look), 'cs')

/** RFC 2047 words as a mail client reads them. */
const decodeHeader = (value: string): string =>
  value
    .replace(/\r\n[ \t]+/g, ' ')
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?UTF-8\?([BQ])\?([^?]*)\?=/gi, (_all, encoding: string, text: string) =>
      encoding.toUpperCase() === 'B'
        ? Buffer.from(text, 'base64').toString('utf8')
        : decodeURIComponent(text.replace(/_/g, ' ').replace(/%/g, '%25').replace(/=/g, '%')),
    )

/** The message's headers as they go on the wire: one entry per header, folded lines joined. */
const wireHeaders = async (centre: MailCentre, content: MailContent) => {
  const message = composeMail({
    row: { id: '019a0000-0000-7000-8000-000000000001' },
    to: 'someone@example.com',
    centre,
    content,
    rendered: await render(centre, content),
    fromAddress: 'no-reply@bookthesport.test',
  })
  const info = await createTransport({ streamTransport: true, buffer: true }).sendMail(nodemailerMailOf(message))
  const raw = (info.message as Buffer).toString('utf8')
  return raw
    .slice(0, raw.indexOf('\r\n\r\n'))
    .split(/\r\n(?![ \t])/)
    .map((line) => {
      const colon = line.indexOf(':')
      return { name: line.slice(0, colon), value: decodeHeader(line.slice(colon + 1).trim()) }
    })
}

/** The visible text of the HTML: no tags, entities read, runs of white space as one. */
const visibleText = (markup: string): string =>
  markup
    .replace(/<head>[\s\S]*<\/head>/, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * The layout (notifications design §2.5, frames G-N3–G-N5): pure, one table layout with inline styles, every value from
 * the palette or `docs/design-language.md` §7, every centre-written value escaped.
 */
describe('Mail layout', () => {
  describe('the look', () => {
    it('takes the tokens the layout uses from §7 of the design language', () => {
      const language = readFileSync(join(__dirname, '../../../docs/design-language.md'), 'utf8')
      const block = /## 7\. Machine-readable tokens[\s\S]*?```json\s*([\s\S]*?)```/.exec(language)?.[1] ?? '{}'
      const tokens = JSON.parse(block) as {
        color: { light: Record<string, string> }
        shadow: { cardLight: string }
      }
      expect(MAIL_TOKENS).toEqual({
        canvas: tokens.color.light.canvas,
        surface: tokens.color.light.surface,
        text: tokens.color.light.text,
        textMuted: tokens.color.light.textMuted,
        border: tokens.color.light.border,
        shadow: tokens.shadow.cardLight,
      })
    })

    it('fills the button from the light palette of `derivePalette`, with white text on teal', async () => {
      const { accent, onAccent } = derivePalette('#0F7C6E', '#F2C14E').light
      expect(mailPaletteOf(CENTRE.look)).toMatchObject({ accent, onAccent })
      expect(onAccent).toBe('#FFFFFF')

      const { html: markup } = await render()

      expect(markup).toContain(`bgcolor="${accent}"`)
      expect(markup).toContain(`color:${onAccent};font-size:16px;font-weight:700`)
    })

    it('puts dark text on the yellow button by rule R1', async () => {
      const { accent, onAccent } = derivePalette('#F5D547', '#1D4ED8').light
      expect(onAccent).not.toBe('#FFFFFF')

      const { html: markup } = await render(SEVER)

      expect(markup).toContain(`bgcolor="${accent}"`)
      expect(markup).toContain(`color:${onAccent};font-size:16px;font-weight:700`)
    })

    it('reads a stored colour that fails R1 as its suggestion, like the site', () => {
      const unreadable = checkColour('#7A7A7A', 'accent')
      expect(unreadable.readable).toBe(false)
      const { accent } = mailPaletteOf({ accentColor: '#7A7A7A', secondaryColor: '#14202B', fontPairKey: 'manrope' })
      expect(accent).toBe(unreadable.suggestion?.value)
    })

    it.each([
      ['manrope', 'Manrope, system-ui, sans-serif'],
      ['outfit_inter', 'Outfit, system-ui, sans-serif'],
      ['sora_source_sans_3', 'Sora, system-ui, sans-serif'],
      ['fraunces_inter', 'Fraunces, system-ui, sans-serif'],
      ['a_key_nobody_knows', 'Manrope, system-ui, sans-serif'],
    ])('uses the first family of the pair %s and loads no web font', async (fontPairKey, family) => {
      const { html: markup } = await render({ ...CENTRE, look: { ...CENTRE.look, fontPairKey } })

      expect(markup).toContain(`font-family:${family}`)
      expect(markup).not.toContain('<link')
      expect(markup).not.toContain('@font-face')
    })

    it('stays in the light scheme, 600 px at most, with no stylesheet to strip', async () => {
      const { html: markup } = await render()

      expect(markup).toContain('color-scheme:light')
      expect(markup).toContain('<meta name="color-scheme" content="light" />')
      expect(markup).toContain('max-width:600px')
      expect(markup).not.toContain('<style')
      expect(markup).not.toContain('<script')
    })

    it('shows the logo with the name as its alt, or the name as text without one', async () => {
      const withLogo = await render()
      expect(withLogo.html).toContain(`src="${String(CENTRE.logoUrl)}"`)
      expect(withLogo.html).toContain('alt="Sportcentrum Jih"')

      const withoutLogo = await render(SEVER)
      expect(withoutLogo.html).not.toContain('api/files')
      expect(visibleText(withoutLogo.html).startsWith('Sportcentrum Sever')).toBe(true)
    })

    it('lists the footer as name, address, then phone and e-mail, and drops empty lines', async () => {
      const { text } = await render()
      expect(
        text.endsWith('Sportcentrum Jih\nJižní 1234/5, 639 00 Brno\n+420 500 100 200 · recepce@sportcentrum-jih.cz'),
      ).toBe(true)

      const bare = await render(SEVER)
      expect(bare.text.endsWith('Sportcentrum Sever')).toBe(true)
    })
  })

  describe('the codes', () => {
    it('attaches one inline PNG per code by cid, and neither a data URI nor a hosted URL', async () => {
      const { html: markup, inlineImages } = await render()

      expect(inlineImages.map(({ cid, filename, contentType }) => ({ cid, filename, contentType }))).toEqual([
        { cid: 'qr-1@bookthesport', filename: 'qr-1.png', contentType: 'image/png' },
        { cid: 'qr-2@bookthesport', filename: 'qr-2.png', contentType: 'image/png' },
      ])
      expect(inlineImages[0]?.content.subarray(1, 4).toString()).toBe('PNG')
      expect(markup).toContain('src="cid:qr-1@bookthesport"')
      expect(markup).toContain('src="cid:qr-2@bookthesport"')
      expect(markup).not.toContain('data:image')
    })

    it('keeps the token out of the HTML and the text', async () => {
      const { html: markup, text } = await render()

      expect(markup).not.toContain('token-of-court')
      expect(text).not.toContain('token-of-court')
    })

    it('lays the cells out so they sit side by side at 600 px and wrap on a phone, with no media query', async () => {
      const { html: markup } = await render()

      expect(markup.match(/display:inline-block;box-sizing:border-box;width:240px;max-width:100%/g)).toHaveLength(2)
      expect(markup).not.toContain('@media')
    })
  })

  describe('with images turned off (Review Focus 4)', () => {
    it('names the day, time and court of every court in the text part and the visible HTML', async () => {
      const { html: markup, text } = await render()

      for (const line of ['Squash · Kurt 2', 'Squash · Kurt 3', 'čt 12. 11. 2026, 18:00–19:00']) {
        expect(text).toContain(line)
        expect(visibleText(markup)).toContain(line)
      }
    })

    it('gives each QR image a useful alt, and links to the bookings in both parts', async () => {
      const { html: markup, text } = await render()

      expect(markup).toContain('alt="QR kód rezervace · Kurt 2"')
      expect(markup).toContain('alt="QR kód rezervace · Kurt 3"')
      expect(markup).toContain('href="http://jih.localhost:5173/bookings"')
      expect(text).toContain('Moje rezervace: http://jih.localhost:5173/bookings')
    })
  })

  describe('centre-written text (XC-19)', () => {
    const hostile: MailContent = {
      ...CONTENT,
      subject: `Rezervace potvrzena: ${SCRIPT}`,
      heading: `Heading ${SCRIPT}`,
      blocks: [
        { kind: 'text', text: `A "quoted" & ${SCRIPT}` },
        { kind: 'court', label: '<i>l</i>', title: '<b>x</b> · Kurt', when: "it's", past: false },
      ],
      codes: [{ caption: `Cap ${SCRIPT}`, alt: `Alt" onerror="x`, token: 't' }],
    }
    const hostileCentre: MailCentre = {
      ...CENTRE,
      name: `Sportcentrum ${SCRIPT}`,
      logoUrl: null,
      contact: { phone: null, email: null, addressLines: [`Ulice ${SCRIPT}`] },
    }

    it('escapes every value in the HTML, and no element or attribute comes out of it', async () => {
      const { html: markup } = await render(hostileCentre, hostile)

      expect(markup).not.toContain('<script')
      expect(markup).not.toContain('<b>x</b>')
      expect(markup).not.toContain('<i>l</i>')
      expect(markup).not.toContain('" onerror="')
      expect(markup).toContain('Sportcentrum &lt;script&gt;alert(1)&lt;/script&gt;')
      expect(markup).toContain('&lt;b&gt;x&lt;/b&gt; · Kurt')
      expect(markup).toContain('A &quot;quoted&quot; &amp; ')
      expect(markup).toContain('it&#39;s')
    })

    it('leaves the text part as the plain text it is', async () => {
      const { text } = await render(hostileCentre, hostile)

      expect(text).toContain(`A "quoted" & ${SCRIPT}`)
      expect(text).toContain('<b>x</b> · Kurt')
      expect(text).toContain(`Sportcentrum ${SCRIPT}`)
    })

    it('the template escapes what it is given and passes only its own output through', () => {
      const compact = (markup: { value: string }) => markup.value.replace(/\s+/g, '')
      const inner = html`<p>${'&'}</p>`
      const items = [html`<li>${1}</li>`, html`<li>${2}</li>`]
      expect(compact(html`<p>${'<b>'}</p>`)).toBe('<p>&lt;b&gt;</p>')
      expect(compact(html`<div>${inner}</div>`)).toBe('<div><p>&amp;</p></div>')
      expect(
        compact(
          html`<ul>
            ${items}
          </ul>`,
        ),
      ).toBe('<ul><li>1</li><li>2</li></ul>')
    })
  })

  describe('headers (Review Focus 3)', () => {
    it('decodes Czech in the name and the subject to exactly those strings, one header each', async () => {
      const name = 'Šťastná hala – Žižkov'
      const subject = 'Připomínka: řízek, čt 12. 11. 2026, 18:00'

      const headers = await wireHeaders({ ...CENTRE, name }, { ...CONTENT, subject })

      expect(headers.filter((header) => header.name === 'From').map((header) => header.value)).toEqual([
        `${name} <no-reply@bookthesport.test>`,
      ])
      expect(headers.filter((header) => header.name === 'Subject').map((header) => header.value)).toEqual([subject])
    })

    it('keeps a name and a subject with line breaks on one line each, and no header comes out of them', async () => {
      const headers = await wireHeaders(
        { ...CENTRE, name: 'Hala\r\nBcc: evil@example.com' },
        { ...CONTENT, subject: 'Subject\r\nBcc: evil@example.com' },
      )

      expect(headers.map((header) => header.name)).not.toContain('Bcc')
      expect(headers.filter((header) => header.name === 'From')).toHaveLength(1)
      expect(headers.filter((header) => header.name === 'Subject')).toHaveLength(1)
    })
  })

  describe('formats', () => {
    it.each([
      ['cs', '2026-11-12', 'čt 12. 11. 2026', '12. 11. 2026'],
      ['en', '2026-11-12', 'Thu 12 Nov 2026', '12 Nov 2026'],
      ['cs', '2027-09-30', 'čt 30. 9. 2027', '30. 9. 2027'],
      ['en', '2027-09-30', 'Thu 30 Sep 2027', '30 Sep 2027'],
    ] as const)('%s %s', (language, date, day, plain) => {
      expect(mailDay(date, language)).toBe(day)
      expect(mailDate(date, language)).toBe(plain)
    })

    it('writes money as the web does: no decimals on whole amounts', () => {
      expect(mailMoney(32000, 'CZK', 'cs')).toBe('320 Kč')
      expect(mailMoney(3250, 'CZK', 'cs')).toBe('32,50 Kč')
      expect(mailMoney(1600, 'EUR', 'en')).toBe('€16')
      expect(mailMoney(40000, 'CZK', 'en')).toBe('CZK 400')
    })

    it('groups Czech and Slovak phones, and leaves others as stored', () => {
      expect(mailPhone('+420500100200')).toBe('+420 500 100 200')
      expect(mailPhone('+421220900100')).toBe('+421 220 900 100')
      expect(mailPhone('+4930123456')).toBe('+4930123456')
    })
  })
})
