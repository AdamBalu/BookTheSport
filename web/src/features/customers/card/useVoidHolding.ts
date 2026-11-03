import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'

import {
  useVoidHoldingPreviewMembership,
  useVoidHoldingPreviewPass,
  useVoidHoldingPreviewVoucher,
  useVoidHoldingVoidImportedMembership,
  useVoidHoldingVoidImportedPass,
  useVoidHoldingVoidImportedVoucher,
  useVoidHoldingVoidMembership,
  useVoidHoldingVoidPass,
  useVoidHoldingVoidVoucher,
} from 'src/api/endpoints/payments/payments'
import { useDebouncedValue } from 'src/common/useDebouncedValue'
import { apiErrorCode, apiErrorDetails } from 'src/utils/apiError'
import { parseMoney } from 'src/utils/money'

import type { VoidTarget } from './holdingDialog'
import type { RefundChoiceDto, VoidPreviewDto } from 'src/api/model'

const AMOUNT_DEBOUNCE_MS = 200

export type VoidRefusal =
  { why: 'denied' | 'not_refundable' | 'void' | 'unavailable' } | { why: 'upcoming'; bookingIds: readonly string[] }

const refusalOf = (error: unknown): VoidRefusal | null => {
  switch (apiErrorCode(error)) {
    case 'PASS_HAS_UPCOMING_USES':
      return { why: 'upcoming', bookingIds: apiErrorDetails(error) }
    case 'HOLDING_NOT_REFUNDABLE':
      return { why: 'not_refundable' }
    case 'HOLDING_VOID':
      return { why: 'void' }
    case 'REFUND_UNAVAILABLE':
      return { why: 'unavailable' }
    case 'FORBIDDEN':
      return { why: 'denied' }
    default:
      return null
  }
}

type VoidOptions = { target: VoidTarget; open: boolean; allowed: boolean }

// One void (G-V9): the amount, split and cap from the server's preview, which refuses as the void does. A pass and a
// voucher give back what they hold; a membership's amount is typed, up to the cap.
export const useVoidHolding = ({ target, open, allowed }: VoidOptions) => {
  const { kind, id } = target
  const imported = target.imported === true
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [amountText, setAmountText] = useState('')
  const [refusedByWrite, setRefusedByWrite] = useState<VoidRefusal | null>(null)
  const enabled = open && allowed && refusedByWrite === null
  const noRetry = { enabled: false, retry: false } as const
  const pass = useVoidHoldingPreviewPass(id, { query: { ...noRetry, enabled: enabled && kind === 'pass' } })
  const voucher = useVoidHoldingPreviewVoucher(id, { query: { ...noRetry, enabled: enabled && kind === 'voucher' } })
  const cap = useVoidHoldingPreviewMembership(id, undefined, {
    query: { ...noRetry, enabled: enabled && kind === 'membership' },
  })
  const typedMinor = parseMoney(amountText)
  const settledMinor = useDebouncedValue(typedMinor, AMOUNT_DEBOUNCE_MS)
  const capMinor = cap.data?.refundableMinor ?? null
  const inRange = (minor: number | null): minor is number =>
    minor !== null && minor > 0 && capMinor !== null && minor <= capMinor
  const typed = useVoidHoldingPreviewMembership(id, inRange(settledMinor) ? { amountMinor: settledMinor } : undefined, {
    query: {
      retry: false,
      enabled: enabled && kind === 'membership' && !imported && inRange(settledMinor),
      placeholderData: keepPreviousData,
    },
  })
  const voidPass = useVoidHoldingVoidPass()
  const voidVoucher = useVoidHoldingVoidVoucher()
  const voidMembership = useVoidHoldingVoidMembership()
  const voidImportedPass = useVoidHoldingVoidImportedPass()
  const voidImportedVoucher = useVoidHoldingVoidImportedVoucher()
  const voidImportedMembership = useVoidHoldingVoidImportedMembership()

  const reading = kind === 'pass' ? pass : kind === 'voucher' ? voucher : cap
  const preview: VoidPreviewDto | null =
    kind === 'membership' && !imported
      ? inRange(typedMinor) && settledMinor === typedMinor
        ? (typed.data ?? null)
        : null
      : (reading.data ?? null)
  const refundableMinor = reading.data?.refundableMinor ?? null
  const nothingLeft = refundableMinor === 0 && !imported ? ({ why: 'not_refundable' } as const) : null
  const refusal = refusedByWrite ?? (reading.isError ? refusalOf(reading.error) : null) ?? nothingLeft
  const amountMinor = kind === 'membership' ? typedMinor : refundableMinor

  return {
    reading,
    preview,
    refusal,
    refundableMinor,
    amountMinor,
    amountText,
    setAmountText,
    aboveCap: typedMinor !== null && capMinor !== null && typedMinor > capMinor,
    canSubmit: preview !== null && (kind !== 'membership' || imported || inRange(typedMinor)),
    saving:
      voidPass.isPending ||
      voidVoucher.isPending ||
      voidMembership.isPending ||
      voidImportedPass.isPending ||
      voidImportedVoucher.isPending ||
      voidImportedMembership.isPending,
    send: (choice: RefundChoiceDto, handlers: { onSuccess: () => void; onError: (error: unknown) => void }) => {
      const data = { ...choice, clientRequestId }
      const settled = {
        onSuccess: handlers.onSuccess,
        onError: (error: unknown) => {
          const refused = refusalOf(error)
          if (refused) setRefusedByWrite(refused)
          else handlers.onError(error)
        },
      }
      if (imported) {
        const why = { reason: choice.reason }
        if (kind === 'pass') voidImportedPass.mutate({ passId: id, data: why }, settled)
        else if (kind === 'voucher') voidImportedVoucher.mutate({ voucherId: id, data: why }, settled)
        else voidImportedMembership.mutate({ membershipId: id, data: why }, settled)
      } else if (kind === 'pass') voidPass.mutate({ passId: id, data }, settled)
      else if (kind === 'voucher') voidVoucher.mutate({ voucherId: id, data }, settled)
      else if (inRange(typedMinor))
        voidMembership.mutate({ membershipId: id, data: { ...data, amountMinor: typedMinor } }, settled)
    },
  }
}
