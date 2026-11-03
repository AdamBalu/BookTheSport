import { useState } from 'react'

import { useCodesCheck } from 'src/api/endpoints/codes/codes'
import { codesCheckBodyCodeMax } from 'src/api/zod/codes/codes.zod'
import { apiErrorCode } from 'src/utils/apiError'

import type { CodeKind, CodeReason, ErrorCode } from 'src/api/model'

// What the customer chose of the tender order (passes design §4.1). The codes stay in this state and the quote's
// in-memory cache: never in a URL or in storage.
export type TenderChoice = { passId: string | null; discountCode: string | null; voucherCode: string | null }

const REASON_KEY: Record<CodeReason, string> = {
  not_valid: 'errors.CODE_NOT_VALID',
  expired: 'errors.CODE_EXPIRED',
  used_up: 'errors.CODE_USED_UP',
  not_for_activity: 'errors.CODE_NOT_FOR_ACTIVITY',
  empty: 'errors.VOUCHER_EMPTY',
  not_ready: 'errors.VOUCHER_NOT_READY',
}
const BLOCKED_KEY = 'errors.CODE_ATTEMPTS_BLOCKED'
const NOT_WITH_PASS_KEY = 'errors.DISCOUNT_NOT_WITH_PASS'

// The api names the code, not which one: with both applied, either can be what it refuses, so both come off.
const CODE_REFUSALS: ReadonlySet<ErrorCode> = new Set([
  'CODE_NOT_VALID',
  'CODE_EXPIRED',
  'CODE_USED_UP',
  'CODE_NOT_FOR_ACTIVITY',
  'CODE_ATTEMPTS_BLOCKED',
])
const VOUCHER_REFUSALS: ReadonlySet<ErrorCode> = new Set(['VOUCHER_EMPTY', 'VOUCHER_NOT_READY', 'HOLDING_VOID'])

// The pass tile and the one code field of a checkout (G-V8). `/codes/check` says what a code is before a quote asks with
// it, so the attempts it counts are the api's and a second code of a kind is refused here, never silently replaced. A
// code the api stops taking later comes off and goes back to the field, with its reason.
export const useCheckoutTenders = (activityId: string, restoredPass: string | null) => {
  const [choice, setChoice] = useState<TenderChoice>({ passId: restoredPass, discountCode: null, voucherCode: null })
  const [typed, setTyped] = useState('')
  const [refusal, setRefusal] = useState<string | null>(null)
  const [passGone, setPassGone] = useState(false)
  const check = useCodesCheck()

  const update = (change: Partial<TenderChoice>) => {
    setChoice((current) => ({ ...current, ...change }))
  }
  const refuse = (key: string, code: string | null = null) => {
    setRefusal(key)
    if (code !== null) setTyped(code)
  }

  const taken = (kind: CodeKind, voucherAccepted: boolean) => {
    if (kind === 'discount') {
      if (choice.discountCode !== null) return 'checkout.code.secondDiscount'
      return choice.passId === null ? null : NOT_WITH_PASS_KEY
    }
    if (choice.voucherCode !== null) return 'checkout.code.secondVoucher'
    return voucherAccepted ? null : 'checkout.code.voucherOff'
  }

  const apply = async (voucherAccepted: boolean) => {
    const code = typed.trim()
    if (code === '') return
    // No code is that long: the api would refuse the request itself, so it reads as a code it does not know (breaker C3).
    if (code.length > codesCheckBodyCodeMax) {
      refuse(REASON_KEY.not_valid)
      return
    }
    setRefusal(null)
    try {
      const { kind, reason } = await check.mutateAsync({ data: { code, activityId } })
      if (kind === null || reason !== null) {
        refuse(REASON_KEY[reason ?? 'not_valid'])
        return
      }
      const clash = taken(kind, voucherAccepted)
      if (clash !== null) {
        refuse(clash)
        return
      }
      update(kind === 'discount' ? { discountCode: code } : { voucherCode: code })
      setTyped('')
    } catch (error) {
      refuse(apiErrorCode(error) === 'CODE_ATTEMPTS_BLOCKED' ? BLOCKED_KEY : 'common.error.retryLater')
    }
  }

  // What a refused quote or confirmation changes here; false leaves the refusal to the form.
  const refused = (error: unknown) => {
    const code = apiErrorCode(error)
    if (code === null) return false
    const { passId, discountCode, voucherCode } = choice
    if (code === 'DISCOUNT_NOT_WITH_PASS' && discountCode !== null) {
      update({ discountCode: null })
      refuse(NOT_WITH_PASS_KEY, discountCode)
      return true
    }
    if (code === 'PASS_NOT_APPLICABLE' && passId !== null) {
      update({ passId: null })
      setPassGone(true)
      return true
    }
    if (VOUCHER_REFUSALS.has(code) && voucherCode !== null) {
      update({ voucherCode: null })
      refuse(`errors.${code}`, voucherCode)
      return true
    }
    if (CODE_REFUSALS.has(code) && (discountCode !== null || voucherCode !== null)) {
      update({ discountCode: null, voucherCode: null })
      refuse(`errors.${code}`, discountCode ?? voucherCode)
      return true
    }
    return false
  }

  return {
    choice,
    typed,
    refusal,
    passGone,
    checking: check.isPending,
    type: (text: string) => {
      setTyped(text)
      setRefusal(null)
    },
    apply,
    refused,
    // The activity stopped taking vouchers after the code was checked; only the quote can say so of the voucher alone.
    quoteRefused: (error: unknown) => {
      if (refused(error)) return
      if (apiErrorCode(error) === 'PAYMENT_METHOD_UNAVAILABLE' && choice.voucherCode !== null) {
        update({ voucherCode: null })
        refuse('checkout.code.voucherOff', choice.voucherCode)
      }
    },
    // A tap on a pass: on or off. A discount goes with no pass (§2.5), and is never silently taken off, so that says why.
    togglePass: (passId: string) => {
      setPassGone(false)
      if (choice.passId === passId) {
        update({ passId: null })
        return false
      }
      if (choice.discountCode !== null) {
        refuse(NOT_WITH_PASS_KEY)
        return false
      }
      setRefusal(null)
      update({ passId })
      return true
    },
    leavePass: () => {
      update({ passId: null })
    },
    removeDiscount: () => {
      update({ discountCode: null })
    },
    removeVoucher: () => {
      update({ voucherCode: null })
    },
  }
}

export type CheckoutTendersState = ReturnType<typeof useCheckoutTenders>
