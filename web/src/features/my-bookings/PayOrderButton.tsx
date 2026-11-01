import { Button, type ButtonProps } from '@mui/material'

import { CardPaperButton } from 'src/components/PaperButton'
import { usePayOnline } from 'src/components/payment/usePayOnline'

type PayOrderButtonProps = {
  orderId: string
  label: string
  filled?: boolean
  size?: ButtonProps['size']
  disabled?: boolean
}

// "Zaplatit online" of an upcoming unpaid booking (G-P6): the outstanding of its order, as the server counts it. The
// detail has the one filled button; the card's is paper.
export const PayOrderButton = ({ orderId, label, filled = false, size, disabled = false }: PayOrderButtonProps) => {
  const { paying, payOrder } = usePayOnline()
  const Action = filled ? Button : CardPaperButton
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
