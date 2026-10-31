import { isEmail } from 'class-validator'

import { MailCentre, MailContent, OutboxRowView } from '../notification-source.port'
import { MailMessage } from './mail-sender.port'
import { RenderedMail } from './render-mail'

/** Header values are one line whatever a centre typed: nothing in a name or subject can start another header (§2.5). */
const oneLine = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim()

interface ComposeInput {
  row: Pick<OutboxRowView, 'id'>
  to: string
  centre: MailCentre
  content: MailContent
  rendered: RenderedMail
  /** The stored files of `content.documents`, read outside the transaction. */
  files?: MailMessage['attachments']
  /** The platform's sending address (`MAIL_FROM_ADDRESS`). */
  fromAddress: string
}

/** Design §2.5: sender, Reply-To and the headers. The `Message-ID` comes from the row, so a retry repeats it (§5.3). */
export const composeMail = ({
  row,
  to,
  centre,
  content,
  rendered,
  files = [],
  fromAddress,
}: ComposeInput): MailMessage => {
  const replyTo = centre.contact.email
  return {
    from: { name: oneLine(centre.name), address: fromAddress },
    // A contact e-mail that fails validation is dropped, and the e-mail still goes out (§11.1).
    replyTo: replyTo !== null && isEmail(replyTo) ? replyTo : null,
    to,
    subject: oneLine(content.subject),
    messageId: `<${row.id}@${fromAddress.slice(fromAddress.indexOf('@') + 1)}>`,
    headers: { 'Auto-Submitted': 'auto-generated' },
    attachments: [...content.attachments, ...files],
    ...rendered,
  }
}
