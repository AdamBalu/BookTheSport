import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { useCodesCheckAtDesk } from 'src/api/endpoints/codes/codes'
import { codesCheckAtDeskBodyCodeMax } from 'src/api/zod/codes/codes.zod'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import type { CodeCheckDto, ErrorCode } from 'src/api/model'

const reasonKey = ({ kind, reason }: CodeCheckDto) => {
  if (kind === 'discount') return 'takePayment.voucher.refusal.discount'
  if (reason === 'expired') return 'takePayment.voucher.refusal.expired'
  if (reason === 'empty' || reason === 'used_up') return 'takePayment.voucher.refusal.empty'
  if (reason === 'not_ready') return 'takePayment.voucher.refusal.notReady'
  return reason === null && kind === 'voucher' ? null : 'takePayment.voucher.refusal.wrong'
}

const RECORD_REFUSALS: Partial<Record<ErrorCode, string>> = {
  CODE_NOT_VALID: 'takePayment.voucher.refusal.wrong',
  CODE_EXPIRED: 'takePayment.voucher.refusal.expired',
  CODE_ATTEMPTS_BLOCKED: 'takePayment.voucher.refusal.blocked',
  VOUCHER_EMPTY: 'takePayment.voucher.refusal.empty',
  VOUCHER_NOT_READY: 'takePayment.voucher.refusal.notReady',
  HOLDING_VOID: 'takePayment.voucher.refusal.empty',
}

type CheckedVoucher = { code: string; last4: string | null; availableMinor: number; validUntil: string | null }

// One code field in the dialog (G-V10): the code stays in this state only, until the recording sends it. The sum it can
// draw is the server's, less what a live payment holds.
export const useVoucherTender = () => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const [code, setCode] = useState('')
  const [checked, setChecked] = useState<CheckedVoucher | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  // The recording answered less than the check did: a live payment holds the difference.
  const [heldBack, setHeldBack] = useState(false)
  const check = useCodesCheckAtDesk()

  const remove = () => {
    setCode('')
    setChecked(null)
    setRefusal(null)
    setHeldBack(false)
  }

  return {
    code,
    checked,
    refusal,
    heldBack,
    checking: check.isPending,
    availableMinor: checked?.availableMinor ?? 0,
    setCode: (text: string) => {
      setCode(text)
      setRefusal(null)
    },
    verify: (onUsable: (availableMinor: number) => void) => {
      const typed = code.trim()
      if (typed === '' || check.isPending) return
      // Longer than any code: the api would refuse the request, so it reads as a wrong code (breaker C3).
      if (typed.length > codesCheckAtDeskBodyCodeMax) {
        setRefusal('takePayment.voucher.refusal.wrong')
        return
      }
      check.mutate(
        { data: { code: typed } },
        {
          onSuccess: (answer) => {
            const refused = reasonKey(answer)
            setRefusal(refused)
            if (refused !== null || answer.remainingMinor === null) return
            setCode('')
            setChecked({
              code: typed,
              last4: answer.last4,
              availableMinor: answer.remainingMinor,
              validUntil: answer.validUntil,
            })
            onUsable(answer.remainingMinor)
          },
          onError: (error) => {
            if (apiErrorCode(error) === 'CODE_ATTEMPTS_BLOCKED') setRefusal('takePayment.voucher.refusal.blocked')
            else enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
          },
        },
      )
    },
    remove,
    // A refusal of the recording, when it is about the voucher: the field comes back with why.
    refused: (error: ErrorCode | null) => {
      const key = error === null ? undefined : RECORD_REFUSALS[error]
      if (key === undefined) return false
      remove()
      setRefusal(key)
      return true
    },
    capAt: (availableMinor: number) => {
      setHeldBack(true)
      setChecked((current) => current && { ...current, availableMinor })
    },
  }
}
