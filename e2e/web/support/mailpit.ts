import { type APIRequestContext, expect } from '@playwright/test'

// Mailpit (docker compose, UI and API on 127.0.0.1:8025) catches every Keycloak e-mail of the dev realm:
// sign-up verification, password reset and staff invitations.
const MAILPIT_API = process.env.E2E_MAILPIT_URL ?? 'http://127.0.0.1:8025/api/v1'

type MailSummary = { ID: string; Created: string; Subject: string }
type MailMessage = { Subject: string; Text: string }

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
