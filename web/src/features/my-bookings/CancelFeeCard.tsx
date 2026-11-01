import { Trans, useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AlertIcon, InfoIcon } from 'src/components/icons/icons'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { leadTime } from 'src/utils/bookingFormat'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { FeeCard, FeeLine } from './CancelSheet.styles'
import { CancelTenderLines } from './CancelTenderLines'
import { useBookingCopy } from './useBookingCopy'

import type { CancellationPreviewDto, MyBookingDto } from 'src/api/model'

const MS_PER_MINUTE = 60_000

// What cancelling now costs (G22, G23, G26): how long ahead, the tier and its amount (gliding when the fee changed),
// the debt it leaves on an unpaid booking, and which courts of the order stay booked (G43). "Rušíte … předem" counts
// from `readAt`, when the api computed the shown fee, so a refreshed fee comes with its own lead time (G26).
type CancelFeeCardProps = { booking: MyBookingDto; preview: CancellationPreviewDto; readAt: number }

export const CancelFeeCard = ({ booking, preview, readAt }: CancelFeeCardProps) => {
  const { t } = useTranslation()
  const copy = useBookingCopy()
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
        <CancelTenderLines booking={booking} preview={preview} />
        {staysLine}
      </FeeCard>
    )

  const ahead = copy.duration(leadTime((Date.parse(booking.startsAt) - readAt) / MS_PER_MINUTE))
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
      <CancelTenderLines booking={booking} preview={preview} />
      {staysLine}
    </FeeCard>
  )
}
