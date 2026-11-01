import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { formatDayMonth } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { formatMinute, wallClock } from 'src/utils/localTime'

import type { RefundReason, RefundRowDto, RefundStatus } from 'src/api/model'

type Tone = 'done' | 'pending' | 'neutral' | 'danger'

const TONE: Record<RefundStatus, Tone> = {
  pending: 'neutral',
  sending: 'neutral',
  accepted: 'done',
  needs_check: 'pending',
  failed: 'danger',
}

const STAFF_REASONS = new Set<RefundReason>([
  'closure',
  'customer_request',
  'service_problem',
  'price_change',
  'recording_error',
  'other',
])

// A row's words: §10.3's statuses. On a gateway refund "Zadáno" means the gateway took the request, not that the money
// arrived; cash, terminal and credit have moved the money and read "Vráceno".
export const useRefundRowText = () => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  return (row: RefundRowDto) => {
    const at = wallClock(row.at, timezone)
    const accepted = row.tender === 'gateway' ? 'refunds.status.accepted_gateway' : 'refunds.status.accepted_other'
    return {
      amount: money(row.amountMinor),
      customer: row.customer.anonymised ? t('takePayment.anonymised') : row.customer.name,
      when: `${formatDayMonth(dayjs(at.date), i18n.language)} ${formatMinute(at.minute)}`,
      reason: t(STAFF_REASONS.has(row.reason) ? `refundFields.reasons.${row.reason}` : `refunds.reason.${row.reason}`),
      where: t(row.target === 'credit' || row.tender === null ? 'refunds.where.credit' : `refunds.where.${row.tender}`),
      status: t(row.status === 'accepted' ? accepted : `refunds.status.${row.status}`),
      tone: TONE[row.status],
    }
  }
}
