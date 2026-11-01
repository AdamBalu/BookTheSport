import { Button } from 'src/components/Button'
import { CardPaperButton, OnCardButton } from 'src/components/PaperButton'
import { usePayOnline } from 'src/components/payment/usePayOnline'

import type { ButtonProps } from '@mui/material'

type PayOrderButtonProps = {
  orderId: string
  label: string
  filled?: boolean
  onCard?: boolean
  size?: ButtonProps['size']
  disabled?: boolean
}

// "Zaplatit online" of an upcoming unpaid booking (G-P6): the outstanding of its order, as the server counts it. The
// detail has the one filled button or the side card's paper one; the list card's takes the canvas fill.
export const PayOrderButton = ({
  orderId,
  label,
  filled = false,
  onCard = false,
  size,
  disabled = false,
}: PayOrderButtonProps) => {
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
      {label}
    </Action>
  )
}
