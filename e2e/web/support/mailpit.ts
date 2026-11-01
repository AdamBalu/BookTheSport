import { type APIRequestContext, expect } from '@playwright/test'

// Mailpit (docker compose, UI and API on 127.0.0.1:8025) catches every e-mail of the dev stack: Keycloak's sign-up
// verification, password reset and staff invitations, and the api's own (notifications design §11). It is shared and
// never cleared: search by a recipient this run made up, never by a total.
const MAILPIT_API = process.env.E2E_MAILPIT_URL ?? 'http://127.0.0.1:8025/api/v1'
const MAILPIT_VIEW = MAILPIT_API.replace(/\/api\/v1$/, '')

type MailSummary = { ID: string; Created: string; Subject: string }
type MailMessage = { Subject: string; Text: string }
type MailAddress = { Name: string; Address: string }
type MailPart = { PartID: string; FileName: string; ContentType: string; ContentID: string; Size: number }

export type FullMail = MailMessage & {
  ID: string
  MessageID: string
  Date: string
  From: MailAddress
  To: MailAddress[]
  ReplyTo: MailAddress[]
  HTML: string
  Inline: MailPart[]
  Attachments: MailPart[]
}

const messagesTo = async (request: APIRequestContext, to: string): Promise<MailSummary[]> => {
  const response = await request.get(`${MAILPIT_API}/search`, { params: { query: `to:"${to}"` } })
  expect(response.ok(), 'Mailpit answers').toBe(true)
  const body = (await response.json()) as { messages: MailSummary[] }
  return body.messages
}

// Waits for the newest e-mail to `to` created after `since` and returns its subject and plain text.
export const waitForMail = async (
  request: APIRequestContext,
  to: string,
  since: Date = new Date(0),
): Promise<MailMessage> => {
  let found: MailSummary | undefined
  await expect
    .poll(
      async () => {
        found = (await messagesTo(request, to)).find((message) => new Date(message.Created) > since)
        return found !== undefined
      },
      { message: `an e-mail to ${to}`, timeout: 20_000 },
    )
    .toBe(true)
  const response = await request.get(`${MAILPIT_API}/message/${found?.ID ?? ''}`)
  return (await response.json()) as MailMessage
}

// The one Keycloak action link (verification, reset or invitation) in a plain-text e-mail.
export const actionLink = (mail: MailMessage): string => {
  const link = /https?:\/\/\S+\/login-actions\/\S+/.exec(mail.Text)?.[0]
  expect(link, 'the e-mail carries a Keycloak action link').toBeDefined()
  return link ?? ''
}

const fullMail = async (request: APIRequestContext, id: string): Promise<FullMail> => {
  const response = await request.get(`${MAILPIT_API}/message/${id}`)
  expect(response.ok(), 'Mailpit returns the message').toBe(true)
  return (await response.json()) as FullMail
}

// Every e-mail to `to`, whole, oldest first. The worker has exited by the time a spec asks, so nothing is on its way.
export const mailsTo = async (request: APIRequestContext, to: string): Promise<FullMail[]> => {
  const summaries = await messagesTo(request, to)
  const mails = await Promise.all(summaries.map(({ ID }) => fullMail(request, ID)))
  return mails.reverse()
}

// The one e-mail to `to` whose subject starts with `subject`; a second one fails the check on purpose.
export const onlyMail = async (request: APIRequestContext, to: string, subject: string): Promise<FullMail> => {
  const matching = (await mailsTo(request, to)).filter((mail) => mail.Subject.startsWith(subject))
  expect(
    matching.map((mail) => mail.Subject),
    `one e-mail "${subject}…" to ${to}`,
  ).toHaveLength(1)
  const [mail] = matching
  if (!mail) throw new Error(`No e-mail "${subject}…" to ${to}`)
  return mail
}

export const mailPart = async (request: APIRequestContext, mailId: string, partId: string): Promise<Buffer> => {
  const response = await request.get(`${MAILPIT_API}/message/${mailId}/part/${partId}`)
  expect(response.ok(), 'Mailpit returns the part').toBe(true)
  return response.body()
}

export const mailHeaders = async (request: APIRequestContext, mailId: string): Promise<Record<string, string[]>> => {
  const response = await request.get(`${MAILPIT_API}/message/${mailId}/headers`)
  expect(response.ok(), 'Mailpit returns the headers').toBe(true)
  return (await response.json()) as Record<string, string[]>
}

// Mailpit's own HTML view of a message, its inline images resolved: what a mail client shows.
export const mailViewUrl = (mailId: string) => `${MAILPIT_VIEW}/view/${mailId}.html`
