import { useTranslation } from 'react-i18next'

import { usePaymentsTestMode } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { CardPaperButton, OnCardButton } from 'src/components/PaperButton'
import { usePayOnline } from 'src/components/payment/usePayOnline'

import type { ButtonProps } from '@mui/material'

type PayOrderButtonProps = {
  orderId: string
  // What the button names; null for the list card's short "Zaplatit online".
  amountMinor: number | null
  filled?: boolean
  onCard?: boolean
  size?: ButtonProps['size']
  disabled?: boolean
}

// "Zaplatit online" ("Simulovat zaplacení" at a test gateway) of an upcoming unpaid booking (G-P6): the outstanding of its order, as the server counts it. The
// detail has the one filled button or the side card's paper one; the list card's takes the canvas fill.
export const PayOrderButton = ({
  orderId,
  amountMinor,
  filled = false,
  onCard = false,
  size,
  disabled = false,
}: PayOrderButtonProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const testMode = usePaymentsTestMode()
  const { paying, payOrder } = usePayOnline()
  const paper = onCard ? OnCardButton : CardPaperButton
  const Action = filled ? Button : paper
  return (
    <Action
      fullWidth
      size={size}
      loading={paying}
      disabled={disabled}
      onClick={() => {
        payOrder(orderId)
      }}
    >
      {amountMinor === null
        ? t(testMode ? 'payOnline.simulatePlain' : 'payOnline.action')
        : t(testMode ? 'payOnline.simulate' : 'payOnline.actionAmount', { price: money(amountMinor) })}
    </Action>
  )
}
