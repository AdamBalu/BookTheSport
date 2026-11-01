import { Language, NotificationKind } from '../../../../generated/prisma'
import { type LocalDate, todayIn } from '../../../catalogue/availability/local-time'
import { LIVE_PROFILE } from '../../../customer/live-profile'
import { mailDate, mailMoney } from '../../../notifications/mail/mail-format'
import {
  MailCentre,
  MailContent,
  NotificationSource,
  OutboxRowView,
  TenantTx,
} from '../../../notifications/notification-source.port'
import { creditBalance } from '../../ledger/balances'
import { expiryDateOf } from '../credit-anchor'
import { lapsesOn } from '../credit-rules'

/** The route of the wallet (credit design §11, `WALLET_ROUTE`). */
const WALLET_PATH = '/credit'

interface Copy {
  greeting: string
  subject: (centre: string, date: string) => string
  heading: string
  body: (amount: string, centre: string, date: string) => string
  moves: string
  action: string
}

const COPY: Readonly<Record<Language, Copy>> = {
  cs: {
    greeting: 'Dobrý den,',
    subject: (centre, date) => `Kredit u ${centre} propadne ${date}`,
    heading: 'Kredit brzy propadne',
    body: (amount, centre, date) => `Kredit ${amount} u ${centre} propadne ${date}.`,
    moves: 'Propadnutí posune další návštěva nebo pohyb na kreditu.',
    action: 'Otevřít kredit',
  },
  en: {
    greeting: 'Hello,',
    subject: (centre, date) => `Your credit at ${centre} lapses on ${date}`,
    heading: 'Your credit lapses soon',
    body: (amount, centre, date) => `Your credit of ${amount} at ${centre} lapses on ${date}.`,
    moves: 'Your next visit or a movement on your credit moves this date.',
    action: 'Open credit',
  },
}

/** The payload as `CreditExpiryTask` writes it, or null. */
const parsePayload = (payload: unknown): { expiresOn: LocalDate } | null => {
  const { expiresOn } = (payload ?? {}) as Readonly<Record<string, unknown>>
  return typeof expiresOn === 'string' ? { expiresOn } : null
}

/**
 * CRD-5, frame G-KC9 (credit design §2.8): true at send time only while a balance would lapse on the same date. A new visit
 * or movement changes the date, so the row ends `skipped / stale`, and it can never prove the old one. The amount is the
 * balance now, never the payload's: a retry cannot state an old fact. The date it states is the one the money really lapses
 * on, counted from this send, because a late rule or an old anchor only starts the 30 days. Injects nothing (ADR draft C), so the worker's own
 * root module provides it.
 */
export class CreditMailSource implements NotificationSource {
  readonly kinds = [NotificationKind.credit_expiry_warning]

  async load(
    tx: TenantTx,
    { payload, language, recipientProfileId: profileId }: OutboxRowView,
    centre: MailCentre,
  ): Promise<MailContent | null> {
    const parsed = parsePayload(payload)
    if (parsed === null) return null
    const live = await tx.customerProfile.findFirst({ where: { id: profileId, ...LIVE_PROFILE }, select: { id: true } })
    if (live === null) return null
    const balanceMinor = await creditBalance(tx, profileId)
    if (balanceMinor <= 0) return null
    const { creditExpiryMonths: months } = await tx.centreSettings.findUniqueOrThrow({
      where: { centreId: centre.id },
      select: { creditExpiryMonths: true },
    })
    const lastDay = await expiryDateOf(tx, profileId, { months, timezone: centre.timezone })
    if (lastDay !== parsed.expiresOn) return null
    const copy = COPY[language]
    const today = todayIn(centre.timezone, new Date())
    const date = mailDate(lapsesOn(lastDay, today, today), language)
    return {
      subject: copy.subject(centre.name, date),
      heading: copy.heading,
      blocks: [
        { kind: 'text', text: copy.greeting },
        { kind: 'text', text: copy.body(mailMoney(balanceMinor, centre.currency, language), centre.name, date) },
        { kind: 'text', text: copy.moves },
      ],
      codes: [],
      action: { label: copy.action, href: `${centre.origin}${WALLET_PATH}` },
      attachments: [],
      documents: [],
      caption: null,
    }
  }
}
