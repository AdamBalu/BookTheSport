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
  verifyLabel?: string
  actions: readonly ReasonAction[]
}

const VERIFY_ONLY: readonly ReasonAction[] = ['verify']
const VERIFY_OR_REVOKE: readonly ReasonAction[] = ['verify', 'revoke']

const documentRow = (reason: CheckInReasonDto, title: string, copy: ReasonCopy) => ({
  key: `${reason.kind}|${reason.groupId ?? ''}`,
  tone: 'flat' as const,
  icon: StudentIcon,
  title,
  caption: copy.t('checkIn.reason.documentCheck', { group: reason.groupName }),
  verifyLabel: copy.t('checkIn.verify.title', { group: reason.groupName }),
  // A membership product's row ends with the product: the reason names no membership to revoke.
  actions: reason.membershipId === null ? VERIFY_ONLY : VERIFY_OR_REVOKE,
})

// §7.4: how each desk reason reads and what it offers, in the order they are listed. A later card adds its action here:
// payments "Přijmout" on unpaid and debt. verify_benefit is BenefitCardsBlock, drawn from the view's cards, so no row.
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
  document_expired: (reason, copy) =>
    documentRow(
      reason,
      copy.t('checkIn.reason.documentExpired', { group: reason.groupName, date: copy.date(reason.date ?? '') }),
      copy,
    ),
  document_unverified: (reason, copy) =>
    documentRow(reason, copy.t('checkIn.reason.documentUnverified', { group: reason.groupName }), copy),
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
