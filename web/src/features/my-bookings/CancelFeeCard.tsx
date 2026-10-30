import { Trans, useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AlertIcon, InfoIcon } from 'src/components/icons/icons'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { leadTime } from 'src/utils/bookingFormat'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { FeeCard, FeeLine } from './CancelSheet.styles'
import { useBookingCopy } from './useBookingCopy'

import type { MyBookingDto } from 'src/api/model'

const MS_PER_MINUTE = 60_000

// What cancelling now costs (G22, G23, G26): how long ahead, the tier and its amount (gliding when the fee changed),
// the debt it leaves on an unpaid booking, and which courts of the order stay booked (G43).
export const CancelFeeCard = ({ booking }: { booking: MyBookingDto }) => {
  const { t } = useTranslation()
  const copy = useBookingCopy()
  const preview = booking.cancellation
  if (!preview) return null
  const stays = booking.siblings.map((sibling) => sibling.resourceName)
  const staysLine = stays.length > 0 && (
    <FeeLine>
      <InfoIcon />
      {t('myBookings.cancel.stays', { count: stays.length, courts: copy.courts(stays) })}
    </FeeLine>
  )
  if (preview.tiers.length === 0)
    return (
      <FeeCard>
        <Typography variant="subtitle1" component="p">
          {t('myBookings.cancel.free')}
        </Typography>
        <Typography variant="caption" component="p">
          {t('myBookings.detail.freeAlways')}
        </Typography>
        {staysLine}
      </FeeCard>
    )

  const ahead = copy.duration(leadTime((Date.parse(booking.startsAt) - copy.now) / MS_PER_MINUTE))
  const tier = preview.tiers.find((candidate) => candidate.current)
  const amount = (
    <span className="tnum">
      <NumberGlide value={preview.feeMinor} format={copy.money} step={MINOR_PER_MAJOR} />
    </span>
  )
  const debtMinor = Math.max(0, preview.feeMinor - booking.payment.settledMinor)
  return (
    <FeeCard>
      <Typography variant="subtitle1" component="p">
        {preview.feeMinor > 0 && tier ? (
          <Trans
            i18nKey={tier.feeKind === 'percent' ? 'myBookings.cancel.aheadPercent' : 'myBookings.cancel.aheadFixed'}
            values={{ ahead, fee: copy.fee(tier.feeKind, tier.feeValue) }}
            components={{ amount }}
          />
        ) : (
          t('myBookings.cancel.aheadFree', { ahead })
        )}
      </Typography>
      {preview.becomesDebt && (
        <FeeLine warning>
          <AlertIcon />
          {t('myBookings.cancel.debt', { price: copy.money(debtMinor) })}
        </FeeLine>
      )}
      {staysLine}
    </FeeCard>
  )
}
