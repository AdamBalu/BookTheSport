export const MAIL_SENDER = Symbol('MAIL_SENDER')

/** One e-mail as the worker hands it to the sender (design §2.5). No binding-specific type crosses this port. */
export interface MailMessage {
  /** The centre's name (one line) at the platform's one sending address. */
  from: { name: string; address: string }
  /** The centre's contact e-mail, when it has a valid one. */
  replyTo: string | null
  to: string
  /** One line. */
  subject: string
  /** `<outboxId@from domain>`: the same on every attempt of a row (§5.3). */
  messageId: string
  headers: Readonly<Record<string, string>>
  /** Null: a text-only e-mail. */
  html: string | null
  text: string
  /** Referenced from the HTML as `cid:<cid>` (the QR codes, never a data URI or a hosted URL). */
  inlineImages: readonly { cid: string; filename: string; contentType: string; content: Buffer }[]
  attachments: readonly { filename: string; contentType: string; content: string }[]
}

export interface MailSender {
  send(message: MailMessage): Promise<void>
}
