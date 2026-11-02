import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { NotFoundView } from 'src/components/NotFoundView'
import { PageLoader } from 'src/components/PageLoader'

import { MY_BOOKINGS_ROUTE } from './routes'

import type { ReactNode } from 'react'

// "Kredit" with the module off stays only for someone still owing for a booking, who needs its pay buttons (design §9.3).
// A failed read goes on to the page, which has its own error, rather than calling a place that may be there "not found".
// A debt paid at the desk ends this place under someone who kept the link, so the page shows the way on.
export const RequireWallet = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation()
  const { credit, reservations } = useCentreModules()
  const wallet = useWalletGetWallet({ query: { enabled: !credit && reservations } })
  if (credit) return <>{children}</>
  if (!reservations) return <NotFoundView />
  if (wallet.isPending) return <PageLoader />
  if (wallet.isError || wallet.data.debtMinor > 0) return <>{children}</>
  return (
    <NotFoundView
      action={
        <Button component={Link} to={MY_BOOKINGS_ROUTE}>
          {t('checkout.confirmed.myBookings')}
        </Button>
      }
    />
  )
}
