import { useState } from 'react'

import { deviceWallet } from 'src/utils/deviceWallet'

import type { PaymentChannel, RemainderMethod } from 'src/api/model'

const PAY_AT_DESK = 'pay_later' as const

export type CheckoutMethod = PaymentChannel | typeof PAY_AT_DESK

// The way to settle what is left, from what the current quote says. A choice the quote no longer offers falls back to
// the first tile: the wallet where the device has one, then the card, then the desk (G-P1). The server counts the
// attempts and answers only the one too many, so "attempts used up" starts from that refusal.
export const useCheckoutMethod = (methods: readonly RemainderMethod[], initial: CheckoutMethod | null) => {
  const [preferred, setPreferred] = useState(initial)
  const [attemptsUsed, setAttemptsUsed] = useState(false)
  const [wallet] = useState(deviceWallet)
  const channels: PaymentChannel[] = methods.includes('gateway') ? [...(wallet ? [wallet] : []), 'all'] : []
  const atDesk = methods.includes(PAY_AT_DESK)
  const selectable: CheckoutMethod[] = [...(attemptsUsed ? [] : channels), ...(atDesk ? [PAY_AT_DESK] : [])]
  const chosen = preferred !== null && selectable.includes(preferred) ? preferred : (selectable[0] ?? null)
  return {
    channels,
    atDesk,
    attemptsUsed,
    chosen,
    channel: chosen === PAY_AT_DESK ? null : chosen,
    choose: setPreferred,
    attemptsRanOut: () => {
      setAttemptsUsed(true)
    },
  }
}

export type CheckoutMethodState = ReturnType<typeof useCheckoutMethod>
