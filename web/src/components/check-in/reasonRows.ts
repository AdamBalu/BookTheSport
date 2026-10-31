import { CashIcon, StudentIcon } from 'src/components/icons/icons'

import type { TFunction } from 'i18next'
import type { CheckInReasonDto, CheckInReasonKind } from 'src/api/model'

export type ReasonCopy = { t: TFunction; money: (minor: number) => string; date: (day: string) => string }

export type ReasonAction = 'verify' | 'revoke'

export type ReasonRowView = {
  key: string
  // warning: mockup .card.row on the warning tint; flat: .card.flat with its actions under it.
  tone: 'warning' | 'flat'
  icon: typeof CashIcon
  title: string
  caption: string | null
  actions: readonly ReasonAction[]
}

const documentRow = (reason: CheckInReasonDto, title: string, copy: ReasonCopy, actions: readonly ReasonAction[]) => ({
  key: `${reason.kind}|${reason.groupId ?? ''}`,
  tone: 'flat' as const,
  icon: StudentIcon,
  title,
  caption: copy.t('checkIn.reason.documentCheck'),
  actions,
})

// §7.4: how each desk reason reads and what it offers, in the order they are listed. A later card adds its action here:
// payments "Přijmout" on unpaid and debt, benefit-cards the verify_benefit row.
const renderers: Partial<Record<CheckInReasonKind, (reason: CheckInReasonDto, copy: ReasonCopy) => ReasonRowView>> = {
  unpaid: (reason, { t, money }) => ({
    key: reason.kind,
    tone: 'warning',
    icon: CashIcon,
    title: t('checkIn.reason.unpaid', { amount: money(reason.amountMinor ?? 0) }),
    caption: null,
    actions: [],
  }),
  debt: (reason, { t, money }) => ({
    key: reason.kind,
    tone: 'warning',
    icon: CashIcon,
    title: t('checkIn.reason.debt', { amount: money(reason.amountMinor ?? 0) }),
    caption: null,
    actions: [],
  }),
  // The reason carries no membership id and the card lists no expired membership, so an expired row cannot revoke yet.
  document_expired: (reason, copy) =>
    documentRow(
      reason,
      copy.t('checkIn.reason.documentExpired', { group: reason.groupName, date: copy.date(reason.date ?? '') }),
      copy,
      ['verify'],
    ),
  document_unverified: (reason, copy) =>
    documentRow(reason, copy.t('checkIn.reason.documentUnverified', { group: reason.groupName }), copy, [
      'verify',
      'revoke',
    ]),
}

const ORDER: readonly CheckInReasonKind[] = ['unpaid', 'debt', 'document_expired', 'document_unverified']

export const reasonRows = (reasons: readonly CheckInReasonDto[], copy: ReasonCopy) =>
  ORDER.flatMap((kind) =>
    reasons
      .filter((reason) => reason.kind === kind)
      .flatMap((reason) => {
        const row = renderers[kind]?.(reason, copy)
        return row ? [{ reason, row }] : []
      }),
  )
