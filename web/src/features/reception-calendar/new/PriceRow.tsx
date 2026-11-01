import { useTranslation } from 'react-i18next'
import { Skeleton, Stack, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { CourtAmount, PriceRow as Row } from './NewBookingDialog.styles'

import type { DeskQuoteDto } from 'src/api/model'

type PriceRowProps = {
  window: string
  walkIn: boolean
  // The picked customer's group names: the candidates the lowest price was taken from (D5).
  groupNames: readonly string[]
  quote: DeskQuoteDto | undefined
  // Two or more picked courts get a price line each (G-R12).
  courts: readonly { id: string; name: string }[]
  minutes: number
  error: unknown
}

// The price of the current choice (screen-reception-new-booking): "Cena · 17:00–18:00", which group's price it is
// and the add-ons (D5, G-R18), the figure gliding to each new desk quote; an unpriced slot reads "Bez ceny" with the
// reason (G-R16); several courts list their prices above it (G-R12). Every amount is the desk quote's (XC-8).
export const PriceRow = ({ window, walkIn, groupNames, quote, courts, minutes, error }: PriceRowProps) => {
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
    <>
      {courts.length > 1 && (
        <Stack spacing={3}>
          {courts.map((court) => {
            const amount = quote?.courts.find((entry) => entry.resourceId === court.id)?.totalMinor
            return (
              <Row key={court.id}>
                <Typography variant="body1" color="textSecondary">
                  {t('receptionBooking.new.courtPrice', { court: court.name, minutes })}
                </Typography>
                <CourtAmount>
                  <LoadSwap
                    inline
                    loading={amount === undefined}
                    skeleton={
                      <Skeleton width={mockupTokens.newBooking.priceSkeleton} aria-label={t('common.loading')} />
                    }
                  >
                    {amount !== undefined && money(amount)}
                  </LoadSwap>
                </CourtAmount>
              </Row>
            )
          })}
        </Stack>
      )}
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
          <LoadSwap
            inline
            loading={!quote}
            skeleton={<Skeleton width={mockupTokens.newBooking.priceSkeleton} aria-label={t('common.loading')} />}
          >
            {quote && <NumberGlide value={quote.totalMinor} format={money} step={MINOR_PER_MAJOR} />}
          </LoadSwap>
        </Typography>
      </Row>
    </>
  )
}
