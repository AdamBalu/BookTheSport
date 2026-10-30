import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { PriceRow as Row } from './NewBookingDialog.styles'

import type { QuoteDto } from 'src/api/model'

type PriceRowProps = {
  window: string
  walkIn: boolean
  // The picked customer's group names: the candidates the lowest price was taken from (D5).
  groupNames: readonly string[]
  quote: QuoteDto | undefined
  error: unknown
}

// The price of the current choice (screen-reception-new-booking): "Cena · 17:00–18:00", which group's price it is
// and the add-ons (D5, G-R18), the figure gliding to each new desk quote; an unpriced slot reads "Bez ceny" with the
// reason (G-R16). Every amount is the desk quote's (XC-8).
export const PriceRow = ({ window, walkIn, groupNames, quote, error }: PriceRowProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const list = (names: readonly string[]) => names.join(t('receptionBooking.new.and'))

  if (error)
    return (
      <Row>
        <div>
          <Typography variant="caption" component="p">
            {t('receptionBooking.new.price', { window })}
          </Typography>
          <Typography variant="caption" component="p">
            {apiErrorCode(error) === 'PRICE_UNAVAILABLE'
              ? t('receptionBooking.new.unpricedReason')
              : t(errorMessageKey(error, 'common.error.unexpected'))}
          </Typography>
        </div>
        <Typography variant="h2" component="p" color="textSecondary">
          {t('receptionBooking.new.unpriced')}
        </Typography>
      </Row>
    )

  const applied = (quote?.appliedGroups ?? []).map((group) => group.name).filter((name) => groupNames.includes(name))
  const addOnsMinor = (quote?.lines ?? [])
    .filter((line) => line.kind === 'add_on')
    .reduce((sum, line) => sum + line.amountMinor, 0)
  const priceOf =
    applied.length === 0
      ? t('receptionBooking.new.regular')
      : [
          t('receptionBooking.new.groupPrice', { groups: list(applied) }),
          groupNames.length > 1 && t('receptionBooking.new.lowestOf', { groups: list(groupNames) }),
        ]
          .filter(Boolean)
          .join(', ')
  const detail = [
    !walkIn && priceOf,
    addOnsMinor > 0 && t('receptionBooking.new.addOnsPrice', { amount: money(addOnsMinor) }),
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <Row>
      <div>
        <Typography variant="caption" component="p">
          {t(walkIn ? 'receptionBooking.new.regularPrice' : 'receptionBooking.new.price', { window })}
        </Typography>
        {detail && (
          <Typography variant="caption" component="p">
            {detail}
          </Typography>
        )}
      </div>
      <Typography variant="figure" className="figure" aria-live="polite">
        {quote ? (
          <NumberGlide value={quote.totalMinor} format={money} step={MINOR_PER_MAJOR} />
        ) : (
          <Skeleton width={mockupTokens.newBooking.priceSkeleton} aria-label={t('common.loading')} />
        )}
      </Typography>
    </Row>
  )
}
