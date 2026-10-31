import { createServer } from 'node:net'
import { createTransport } from 'nodemailer'

import { MailConfigData } from '../../src/config/app-config.service'
import { composeMail } from '../../src/notifications/mail/compose-mail'
import { MailMessage } from '../../src/notifications/mail/mail-sender.port'
import { classifySmtpError, smtpResponseCode } from '../../src/notifications/mail/smtp-error'
import { nodemailerMailOf, smtpTransportOptions } from '../../src/notifications/mail/smtp-mail-sender'
import { MailCentre } from '../../src/notifications/notification-source.port'
import { centreMailHost } from '../../src/utils/web-origin.utils'
import { smtpFailure } from '../utils/fake-mail-sender'
import { STUB_CONTENT } from '../utils/notifications.utils'

const MAIL: MailConfigData = {
  host: 'smtp.example.test',
  port: 2525,
  secure: false,
  user: undefined,
  password: undefined,
  from: 'no-reply@bookthesport.test',
  requireTls: false,
}

const CENTRE: MailCentre = {
  id: 'a1b2c3d4-0000-4000-8000-000000000003',
  slug: 'skript',
  name: 'Sportcentrum <script>alert(1)</script>',
  timezone: 'Europe/Prague',
  currency: 'CZK',
  origin: 'http://skript.bookthesport.test',
  logoUrl: null,
  contact: { phone: null, email: null, addressLines: [] },
  look: { accentColor: '#6D28D9', secondaryColor: '#14202B', fontPairKey: 'manrope' },
}

const compose = (centre: MailCentre, content = STUB_CONTENT): MailMessage =>
  composeMail({
    row: { id: '019a0000-0000-7000-8000-000000000001' },
    to: 'someone@example.com',
    centre,
    content,
    rendered: { html: '<p>Stub</p>', text: 'Stub', inlineImages: [] },
    fromAddress: MAIL.from,
  })

/** The message exactly as nodemailer would put it on the wire. */
const rawHeadersOf = async (message: MailMessage): Promise<string> => {
  const transport = createTransport({ streamTransport: true, buffer: true })
  const info = await transport.sendMail(nodemailerMailOf(message))
  const raw = (info.message as Buffer).toString('utf8')
  return raw.slice(0, raw.indexOf('\r\n\r\n'))
}

describe('classifySmtpError (design §5.2)', () => {
  it.each([
    ['a refused recipient', { code: 'EENVELOPE', responseCode: 550 }, 'rejected'],
    ['a permanent reply', { responseCode: 554 }, 'rejected'],
    ['a greylisting reply', { code: 'EENVELOPE', responseCode: 451 }, 'temporary'],
    ['a busy server', { responseCode: 421 }, 'temporary'],
    ['a refused connection', { code: 'ECONNECTION' }, 'unavailable'],
    ['a timeout', { code: 'ETIMEDOUT' }, 'unavailable'],
    ['a broken socket', { code: 'ESOCKET' }, 'unavailable'],
    ['an unknown host', { code: 'EDNS' }, 'unavailable'],
    ['a refused login', { code: 'EAUTH' }, 'unavailable'],
    ['a refused login, by the reply only', { responseCode: 535 }, 'unavailable'],
    ['a refused login with its code', { code: 'EAUTH', responseCode: 535 }, 'unavailable'],
    ['anything else', { code: 'ESTREAM' }, 'temporary'],
  ] as const)('%s', (_name, fields, expected) => {
    expect(classifySmtpError(smtpFailure(fields))).toBe(expected)
  })

  it.each([[null], [undefined], ['a string'], [42]])('treats a thrown %s as temporary', (thrown) => {
    expect(classifySmtpError(thrown)).toBe('temporary')
    expect(smtpResponseCode(thrown)).toBeNull()
  })

  it('reads only a numeric reply code', () => {
    expect(smtpResponseCode(smtpFailure({ responseCode: 550 }))).toBe(550)
    expect(smtpResponseCode({ responseCode: '550 jana@example.com' })).toBeNull()
  })

  it("classifies nodemailer's own error for a closed port as unavailable", async () => {
    const server = createServer()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as { port: number }
    await new Promise((resolve) => server.close(resolve))

    const transport = createTransport({ ...smtpTransportOptions({ ...MAIL, host: '127.0.0.1', port }), pool: false })
    const failure: unknown = await transport.sendMail(nodemailerMailOf(compose(CENTRE))).catch((err: unknown) => err)

    expect(classifySmtpError(failure)).toBe('unavailable')
  })
})

describe('SmtpMailSender options (design §5.2, §11.1)', () => {
  it('pools two connections with the timeouts and keeps nodemailer silent', () => {
    expect(smtpTransportOptions(MAIL)).toEqual({
      host: 'smtp.example.test',
      port: 2525,
      secure: false,
      requireTLS: false,
      pool: true,
      maxConnections: 2,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
      logger: false,
      debug: false,
    })
  })

  it('logs in only when a user is set, and passes the deployed TLS requirement on', () => {
    expect(smtpTransportOptions({ ...MAIL, user: 'mailer', password: 'secret', requireTls: true })).toMatchObject({
      auth: { user: 'mailer', pass: 'secret' },
      requireTLS: true,
    })
  })

  it('never reads a file or a URL for a message', () => {
    expect(nodemailerMailOf(compose(CENTRE))).toMatchObject({ disableFileAccess: true, disableUrlAccess: true })
  })
})

describe('composeMail on the wire (design §2.5, §11.1)', () => {
  const headerLines = (raw: string, name: string) => raw.split('\r\n').filter((line) => line.startsWith(`${name}:`))

  it("keeps skript's name inside one From header, as the display name", async () => {
    const raw = await rawHeadersOf(compose(CENTRE))
    expect(headerLines(raw, 'From')).toEqual([
      'From: "Sportcentrum <script>alert(1)</script>" <no-reply@bookthesport.test>',
    ])
  })

  it('cannot start another header from a centre name or a subject with CRLF', async () => {
    const hostile = 'Hala\r\nBcc: stranger@example.com'
    const raw = await rawHeadersOf(compose({ ...CENTRE, name: hostile }, { ...STUB_CONTENT, subject: hostile }))
    expect(headerLines(raw, 'From')).toEqual(['From: "Hala Bcc: stranger@example.com" <no-reply@bookthesport.test>'])
    expect(headerLines(raw, 'Subject')).toEqual(['Subject: Hala Bcc: stranger@example.com'])
    expect(headerLines(raw, 'Bcc')).toEqual([])
  })

  it('sets the stable Message-ID and Auto-Submitted, with no List-Unsubscribe', async () => {
    const raw = await rawHeadersOf(compose(CENTRE))
    expect(headerLines(raw, 'Message-ID')).toEqual([
      'Message-ID: <019a0000-0000-7000-8000-000000000001@bookthesport.test>',
    ])
    expect(headerLines(raw, 'Auto-Submitted')).toEqual(['Auto-Submitted: auto-generated'])
    expect(headerLines(raw, 'List-Unsubscribe')).toEqual([])
  })

  it('takes a valid contact e-mail as Reply-To and drops one that fails validation', async () => {
    const withContact = (email: string | null) => ({ ...CENTRE, contact: { ...CENTRE.contact, email } })
    const valid = await rawHeadersOf(compose(withContact('recepce@example.com')))
    expect(headerLines(valid, 'Reply-To')).toEqual(['Reply-To: recepce@example.com'])
    for (const email of [null, 'not an address', 'a@example.com\r\nBcc: stranger@example.com']) {
      const message = compose(withContact(email))
      expect(message.replyTo).toBeNull()
      expect(headerLines(await rawHeadersOf(message), 'Reply-To')).toEqual([])
    }
  })
})

describe('centreMailHost (design §2.5)', () => {
  const jih = { slug: 'jih', customDomain: 'sportcentrum-jih.test' }
  const sever = { slug: 'sever', customDomain: null }

  it('uses the custom domain only where it opens: stage and production', () => {
    expect(centreMailHost(jih, ['Book.test', 'other.test'], 'production')).toBe('sportcentrum-jih.test')
    expect(centreMailHost(jih, ['Book.test', 'other.test'], 'stage')).toBe('sportcentrum-jih.test')
    expect(centreMailHost(jih, ['Book.test', 'other.test'], 'dev')).toBe('jih.book.test')
    expect(centreMailHost(jih, ['Book.test', 'other.test'], 'test')).toBe('jih.book.test')
  })

  it('falls back to the first base domain without a custom domain', () => {
    expect(centreMailHost(sever, ['book.test', 'other.test'], 'production')).toBe('sever.book.test')
  })
})
