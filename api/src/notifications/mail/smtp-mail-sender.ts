import { Injectable, OnModuleDestroy } from '@nestjs/common'
import { createTransport, SendMailOptions, Transporter } from 'nodemailer'

import { AppConfigService, MailConfigData } from '../../config/app-config.service'
import { MailMessage, MailSender } from './mail-sender.port'

const CONNECTION_TIMEOUT_MS = 10_000
const SOCKET_TIMEOUT_MS = 30_000

/** Design §5.2: a timeout stops the run, so a live run never outlasts the 15-minute lease. nodemailer logs nothing. */
export const smtpTransportOptions = (mail: MailConfigData) => ({
  host: mail.host,
  port: mail.port,
  secure: mail.secure,
  requireTLS: mail.requireTls,
  ...(mail.user === undefined ? {} : { auth: { user: mail.user, pass: mail.password } }),
  pool: true as const,
  maxConnections: 2,
  connectionTimeout: CONNECTION_TIMEOUT_MS,
  greetingTimeout: CONNECTION_TIMEOUT_MS,
  socketTimeout: SOCKET_TIMEOUT_MS,
  logger: false,
  debug: false,
})

/** A message as nodemailer takes it. No file or URL is ever read: the content is what the message holds. */
export const nodemailerMailOf = (message: MailMessage): SendMailOptions => ({
  from: message.from,
  ...(message.replyTo === null ? {} : { replyTo: message.replyTo }),
  to: message.to,
  subject: message.subject,
  messageId: message.messageId,
  headers: { ...message.headers },
  ...(message.html === null ? {} : { html: message.html }),
  text: message.text,
  attachments: [
    ...message.inlineImages.map((image) => ({ ...image, contentDisposition: 'inline' as const })),
    ...message.attachments.map((attachment) => ({ ...attachment })),
  ],
  disableFileAccess: true,
  disableUrlAccess: true,
})

/** Design §7.2: the only binding of the mail port and the only importer of nodemailer (ADR draft B). */
@Injectable()
export class SmtpMailSender implements MailSender, OnModuleDestroy {
  private readonly transport: Transporter

  constructor(config: AppConfigService) {
    this.transport = createTransport(smtpTransportOptions(config.mail))
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail(nodemailerMailOf(message))
  }

  onModuleDestroy(): void {
    this.transport.close()
  }
}
