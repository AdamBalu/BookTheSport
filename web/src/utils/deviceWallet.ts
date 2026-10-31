import type { PaymentChannel } from 'src/api/model'

type ApplePayWindow = Window & { ApplePaySession?: { canMakePayments: () => boolean } }

const appleCanPay = () => {
  try {
    return (window as ApplePayWindow).ApplePaySession?.canMakePayments() === true
  } catch {
    return false
  }
}

const googleCanPay = () => {
  const agent = window.navigator.userAgent
  return agent.includes('Android') || (agent.includes('Chrome/') && !/Edg\/|OPR\//.test(agent))
}

// The wallet tile of this device (payments design §10, G-P1), hidden where it has none. Which wallet a customer really
// holds only the gateway's page learns, and it falls back to a card (§2.8), so this is a good guess, not a promise.
export const deviceWallet = (): Extract<PaymentChannel, 'apple_pay' | 'google_pay'> | null => {
  if (appleCanPay()) return 'apple_pay'
  return googleCanPay() ? 'google_pay' : null
}
