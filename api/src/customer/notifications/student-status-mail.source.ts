import { Language, NotificationKind } from '../../../generated/prisma'
import { LocalDate, toLocalDate } from '../../catalogue/availability/local-time'
import { mailDate } from '../../notifications/mail/mail-format'
import {
  MailCentre,
  MailContent,
  NotificationSource,
  OutboxRowView,
  TenantTx,
} from '../../notifications/notification-source.port'
import { laterEnd, VERIFIED_DOCUMENT_MEMBERSHIP } from '../document-status'

const COPY: Readonly<Record<Language, { greeting: string; heading: (date: string) => string; body: string }>> = {
  cs: {
    greeting: 'Dobrý den,',
    heading: (date) => `Studentský status končí ${date}`,
    body: 'Prodloužíte ho na recepci.',
  },
  en: {
    greeting: 'Hello,',
    heading: (date) => `Your student status ends on ${date}`,
    body: 'You can renew it at reception.',
  },
}

/** The payload as `StudentStatusExpiryTask` writes it, or null. */
const parsePayload = (payload: unknown): { membershipId: number; validUntil: LocalDate } | null => {
  const { membershipId, validUntil } = (payload ?? {}) as Readonly<Record<string, unknown>>
  return typeof membershipId === 'number' && typeof validUntil === 'string' ? { membershipId, validUntil } : null
}

/**
 * STU-2, plan P1: the end of a verified document status. True at send time only while the membership is live and its
 * date unchanged; a renewal in place changes the date, and a later membership of the same status means this date is no
 * longer the end. Injects nothing (ADR draft C), so the worker's own root module provides it.
 */
export class StudentStatusMailSource implements NotificationSource {
  readonly kinds = [NotificationKind.student_status_expiry]

  async load(
    tx: TenantTx,
    { payload, language }: OutboxRowView,
    _centre: MailCentre,
    now: Date,
  ): Promise<MailContent | null> {
    const parsed = parsePayload(payload)
    if (parsed === null) return null
    const live = { ...VERIFIED_DOCUMENT_MEMBERSHIP, OR: [{ revokedAt: null }, { revokedAt: { gt: now } }] }
    const membership = await tx.customerGroupMembership.findFirst({
      where: { ...live, id: parsed.membershipId },
      select: { customerProfileId: true, groupId: true, validUntil: true },
    })
    if (membership?.validUntil == null || toLocalDate(membership.validUntil) !== parsed.validUntil) return null
    const sameStatus = await tx.customerGroupMembership.findMany({
      where: { ...live, customerProfileId: membership.customerProfileId, groupId: membership.groupId },
      select: { validUntil: true },
    })
    const latest = sameStatus.reduce<LocalDate | null>(
      (end, { validUntil }) => laterEnd(end, validUntil === null ? null : toLocalDate(validUntil)),
      parsed.validUntil,
    )
    if (latest !== parsed.validUntil) return null
    const copy = COPY[language]
    const heading = copy.heading(mailDate(parsed.validUntil, language))
    return {
      subject: heading,
      heading,
      blocks: [
        { kind: 'text', text: copy.greeting },
        { kind: 'text', text: copy.body },
      ],
      codes: [],
      action: null,
      attachments: [],
      documents: [],
      caption: null,
    }
  }
}
