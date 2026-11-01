import { Language, NotificationKind } from '../../../generated/prisma'
import { LocalDate, todayIn, toLocalDate } from '../../catalogue/availability/local-time'
import { LIVE_PROFILE } from '../../customer/live-profile'
import { mailDate } from '../../notifications/mail/mail-format'
import {
  MailCentre,
  MailContent,
  NotificationSource,
  OutboxRowView,
  TenantTx,
} from '../../notifications/notification-source.port'
import { laterMembershipWhere, SPAN_OF_GROUP } from '../memberships/later-membership'
import { isOnSale, SOLD_PRODUCT, SoldProduct } from '../sales/sold-product'

/** The route of the customer's passes (passes design §13.1, `screen-account-passes`). */
const PASSES_PATH = '/credit/passes'

interface Copy {
  greeting: string
  heading: (name: string, date: string) => string
  validUntil: (name: string, date: string) => string
  renew: { both: string; account: string; desk: string }
  action: string
}

const COPY: Readonly<Record<Language, Copy>> = {
  cs: {
    greeting: 'Dobrý den,',
    heading: (name, date) => `${name} končí ${date}`,
    validUntil: (name, date) => `${name} platí do ${date}.`,
    renew: {
      both: 'Prodloužit ho můžete v účtu nebo na recepci.',
      account: 'Prodloužit ho můžete v účtu.',
      desk: 'Prodloužit ho můžete na recepci.',
    },
    action: 'Moje permanentky',
  },
  en: {
    greeting: 'Hello,',
    heading: (name, date) => `${name} ends ${date}`,
    validUntil: (name, date) => `${name} is valid until ${date}.`,
    renew: {
      both: 'You can renew it in your account or at the desk.',
      account: 'You can renew it in your account.',
      desk: 'You can renew it at the desk.',
    },
    action: 'My passes',
  },
}

/** The payload as `ProductsWorkTask` writes it, or null. */
const parsePayload = (payload: unknown): { membershipId: string; endsOn: LocalDate } | null => {
  const { membershipId, endsOn } = (payload ?? {}) as Readonly<Record<string, unknown>>
  return typeof membershipId === 'string' && typeof endsOn === 'string' ? { membershipId, endsOn } : null
}

/** Only where the product is sold today: nothing when it is sold nowhere, or archived. */
const renewalOf = (copy: Copy, product: SoldProduct, today: LocalDate): string[] => {
  if (!isOnSale(product, today)) return []
  if (product.soldOnline && product.soldAtDesk) return [copy.renew.both]
  if (product.soldOnline) return [copy.renew.account]
  return product.soldAtDesk ? [copy.renew.desk] : []
}

/**
 * MEM-2, frame G-V14 (passes design §2.3): true at send time only while the membership is live, its end unchanged, no
 * later one of the same group exists and the customer still wants reminders. The mail promises only what the system
 * does: the second sentence names the places the product is sold in today. Injects nothing (ADR draft C), so the
 * worker's own root module provides it.
 */
export class MembershipMailSource implements NotificationSource {
  readonly kinds = [NotificationKind.membership_expiry]

  async load(
    tx: TenantTx,
    { payload, language }: OutboxRowView,
    centre: MailCentre,
    now: Date,
  ): Promise<MailContent | null> {
    const parsed = parsePayload(payload)
    if (parsed === null) return null
    const membership = await tx.membership.findFirst({
      where: {
        id: parsed.membershipId,
        voidedAt: null,
        customerProfile: { ...LIVE_PROFILE, deletedAt: null, reminderEmails: true },
      },
      select: { ...SPAN_OF_GROUP, orderLine: { select: { label: true } }, product: { include: SOLD_PRODUCT } },
    })
    if (membership === null || toLocalDate(membership.endsOn) !== parsed.endsOn) return null
    if ((await tx.membership.count({ where: laterMembershipWhere(membership) })) > 0) return null
    const copy = COPY[language]
    const name = membership.orderLine?.label ?? membership.product.name
    const date = mailDate(parsed.endsOn, language)
    const renew = renewalOf(copy, membership.product, todayIn(centre.timezone, now))
    return {
      subject: copy.heading(name, date),
      heading: copy.heading(name, date),
      blocks: [
        { kind: 'text', text: copy.greeting },
        { kind: 'text', text: [copy.validUntil(name, date), ...renew].join(' ') },
      ],
      codes: [],
      action: { label: copy.action, href: `${centre.origin}${PASSES_PATH}` },
      attachments: [],
      documents: [],
      caption: null,
    }
  }
}
