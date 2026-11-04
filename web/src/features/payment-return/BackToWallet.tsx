import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router'

import { WALLET_ROUTE } from 'src/app/routes'
import { Button } from 'src/components/Button'
import { PaperButton } from 'src/components/PaperButton'
import { bookingReturn, clearBookingReturn } from 'src/utils/bookingReturn'

export const BackToWallet = () => {
  const { t } = useTranslation()
  return (
    <Button component={Link} to={WALLET_ROUTE}>
      {t('paymentReturn.topUp.back')}
    </Button>
  )
}

// Plan §1: a customer who left a booking to top up goes back to it first; the wallet stays one tap away.
export const TopUpDoneActions = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [booking] = useState(bookingReturn)
  if (booking === null) return <BackToWallet />
  return (
    <>
      <Button component={Link} to={booking} onClick={clearBookingReturn}>
        {t('paymentReturn.topUp.backToBooking')}
      </Button>
      <PaperButton
        onClick={() => {
          clearBookingReturn()
          void navigate(WALLET_ROUTE)
        }}
      >
        {t('paymentReturn.topUp.back')}
      </PaperButton>
    </>
  )
}
