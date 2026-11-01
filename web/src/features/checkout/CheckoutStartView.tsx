import { useTranslation } from 'react-i18next'
import { Navigate, useLocation, useSearchParams } from 'react-router'

import { useCentre } from 'src/centre/useCentre'
import { NotFoundView } from 'src/components/NotFoundView'
import { Page } from 'src/components/payment/Checkout.styles'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'
import { apiErrorDetails, errorMessageKey } from 'src/utils/apiError'
import { wallClock } from 'src/utils/localTime'

import { useCheckoutStart } from './checkout.queries'
import { checkoutPath, pickerPath, readSelection } from './checkout.selection'
import { CheckoutSkeleton } from './CheckoutSkeleton'
import { CheckoutStateCard } from './CheckoutStateCard'

import type { StartSelection } from './checkout.selection'

const CheckoutStart = ({ selection }: { selection: StartSelection }) => {
  const { t } = useTranslation()
  const { key } = useLocation()
  const { timezone } = useCentre()
  const { check, prepay, hold } = useCheckoutStart(selection, key)
  const pickerTo = pickerPath(selection.activityId, wallClock(selection.startsAt, timezone).date)
  const failure = check.error ?? hold.error

  if (prepay || failure)
    return (
      <Page>
        <CheckoutTitle to={pickerTo} />
        <CheckoutStateCard
          title={prepay ? undefined : t('checkout.refusedTitle')}
          message={
            prepay
              ? t('checkout.prepay')
              : t(errorMessageKey(failure, 'common.error.retryLater'), {
                  count: Number(apiErrorDetails(failure)[0] ?? 0),
                })
          }
          to={pickerTo}
        />
      </Page>
    )
  if (hold.data) return <Navigate to={checkoutPath(hold.data)} replace />
  return <CheckoutSkeleton pickerTo={pickerTo} />
}

// Checkout's entry for a selection (§18.7): the price check, then the hold of the order, then the order's checkout.
// A customer who must prepay (G12) or whose hold the api refuses (time taken, the court limit, blocked) sees why, with
// the way back to the picker; nothing is held for them. A malformed selection is no page.
export const CheckoutStartView = () => {
  const [params] = useSearchParams()
  const selection = readSelection(params)
  return selection ? <CheckoutStart selection={selection} /> : <NotFoundView />
}
