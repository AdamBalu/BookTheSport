import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { StateCard } from 'src/components/payment/Checkout.styles'

type CheckoutStateCardProps = { title?: string; message: string; to: string; onLeave?: () => void }

// Mockup G15 card: what happened, and "Vybrat znovu" back to the picker on the booking's day.
export const CheckoutStateCard = ({ title, message, to, onLeave }: CheckoutStateCardProps) => {
  const { t } = useTranslation()
  return (
    <StateCard>
      {title && (
        <Typography variant="h2" component="h2">
          {title}
        </Typography>
      )}
      <Typography variant={title ? 'caption' : 'subtitle1'} component="p">
        {message}
      </Typography>
      <Button component={Link} to={to} fullWidth onClick={onLeave}>
        {t('checkout.chooseAgain')}
      </Button>
    </StateCard>
  )
}
