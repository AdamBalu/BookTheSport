import { MailMessage, MailSender } from '../../src/notifications/mail/mail-sender.port'

/** A failure as nodemailer shapes it. Mail servers quote recipients in their messages, hence `message`. */
export const smtpFailure = (fields: { code?: string; responseCode?: number; message?: string }): Error =>
  Object.assign(new Error(fields.message ?? 'Mail command failed'), fields)

/** The mail port's test binding (design §7.2): records every attempt, and throws what `failNext` queued. */
export class FakeMailSender implements MailSender {
  attempts: MailMessage[] = []
  sent: MailMessage[] = []
  private failures: Error[] = []

  failNext(...failures: Error[]): void {
    this.failures.push(...failures)
  }

  reset(): void {
    this.attempts = []
    this.sent = []
    this.failures = []
  }

  send(message: MailMessage): Promise<void> {
    this.attempts.push(message)
    const failure = this.failures.shift()
    if (failure) return Promise.reject(failure)
    this.sent.push(message)
    return Promise.resolve()
  }
}
