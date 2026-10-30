import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { IconButton, Typography } from '@mui/material'

import { ChevronLeftIcon } from 'src/components/icons/icons'

import { TitleRow } from './CheckoutView.styles'

// "Shrnutí a platba" with Zpět to the picker on the booking's day (leaving releases the hold).
export const CheckoutTitle = ({ to, onBack }: { to: string; onBack?: () => void }) => {
  const { t } = useTranslation()
  return (
    <TitleRow>
      <IconButton component={Link} to={to} aria-label={t('checkout.back')} onClick={onBack}>
        <ChevronLeftIcon />
      </IconButton>
      <Typography variant="h1">{t('checkout.title')}</Typography>
    </TitleRow>
  )
}
