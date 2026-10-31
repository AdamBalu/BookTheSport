import { isEmail } from 'class-validator'

import { MailCentre, MailContent, OutboxRowView } from '../notification-source.port'
import { MailMessage } from './mail-sender.port'

/** The text part and, once the layout exists, the HTML part with its inline images (T3). */
type RenderedMail = Pick<MailMessage, 'html' | 'text' | 'inlineImages'>

/** Header values are one line whatever a centre typed: nothing in a name or subject can start another header (§2.5). */
const oneLine = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim()

/** Plain text, no layout. T3 replaces this with the centre's layout, the HTML part and the QR images. */
export const renderPlainMail = (content: MailContent): RenderedMail => ({
  html: null,
  text: [
    content.heading,
    ...content.blocks.map((block) =>
      block.kind === 'text' ? block.text : block.rows.map((row) => `${row.label}: ${row.value}`).join('\n'),
    ),
    ...(content.action ? [`${content.action.label}: ${content.action.href}`] : []),
    ...(content.caption === null ? [] : [content.caption]),
  ].join('\n\n'),
  inlineImages: [],
})

interface ComposeInput {
  row: Pick<OutboxRowView, 'id'>
  to: string
  centre: MailCentre
  content: MailContent
  rendered: RenderedMail
  /** The platform's sending address (`MAIL_FROM_ADDRESS`). */
  fromAddress: string
}

/** Design §2.5: sender, Reply-To and the headers. The `Message-ID` comes from the row, so a retry repeats it (§5.3). */
export const composeMail = ({ row, to, centre, content, rendered, fromAddress }: ComposeInput): MailMessage => {
  const replyTo = centre.contact.email
  return {
    from: { name: oneLine(centre.name), address: fromAddress },
    // A contact e-mail that fails validation is dropped, and the e-mail still goes out (§11.1).
    replyTo: replyTo !== null && isEmail(replyTo) ? replyTo : null,
    to,
    subject: oneLine(content.subject),
    messageId: `<${row.id}@${fromAddress.slice(fromAddress.indexOf('@') + 1)}>`,
    headers: { 'Auto-Submitted': 'auto-generated' },
    attachments: content.attachments,
    ...rendered,
  }
}
