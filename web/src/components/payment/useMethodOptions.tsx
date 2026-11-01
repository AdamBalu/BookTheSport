import { useTranslation } from 'react-i18next'

import { BenefitCardIcon, CashIcon, PhoneIcon } from 'src/components/icons/icons'

import type { CheckoutMethodState } from './useCheckoutMethod'
import type { ChoiceOption } from 'src/components/form/ChoiceGroup'

// The tiles of a method: online from what the device has, on the gateway's page (D1, D7), then the desk. They stay
// drawn, dimmed, once the attempts are used up (G-P1).
export const useMethodOptions = ({ channels, atDesk, attemptsUsed }: CheckoutMethodState): ChoiceOption[] => {
  const { t } = useTranslation()
  return [
    ...channels.map((channel) => ({
      value: channel,
      title: t(`checkout.channel.${channel}`),
      caption: t('checkout.onGateway'),
      icon: channel === 'all' ? <BenefitCardIcon /> : <PhoneIcon />,
      disabled: attemptsUsed,
    })),
    ...(atDesk ? [{ value: 'pay_later', title: t('checkout.payAtDesk'), caption: null, icon: <CashIcon /> }] : []),
  ]
}
