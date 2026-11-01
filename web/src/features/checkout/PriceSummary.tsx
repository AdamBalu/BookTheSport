import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { Divider, Figure, Summary, SummaryRow, SummaryRows, TotalRow } from 'src/components/payment/Checkout.styles'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { courtSummary } from './checkout.format'

import type { BookingBenefitPriceDto, BookingPriceDto, HeldOrderDto } from 'src/api/model'

// The order summary from the quote alone: per court "Kurt 2 · 60 min", its surcharges (D3) and its chosen add-ons,
// then the order total gliding to each quote (G38: one group of rows per court). With cards, what they cover and what
// is left replace the total (G-B3): the lines stay at the full price, and the figures are the quote's. `credit`: part of
// it comes from credit, and what is left closes the summary (G-KC3); with credit paying all of it, the total stands.
export const PriceSummary = ({
  order,
  price,
  benefit,
  credit = null,
}: {
  order: HeldOrderDto
  price: BookingPriceDto
  benefit: BookingBenefitPriceDto | null
  credit?: { drawMinor: number; restMinor: number } | null
}) => {
  const { t } = useTranslation()
  const money = useMoney()
  const addOnOf = (addOnId: string | null) => order.addOns.find((addOn) => addOn.addOnId === addOnId)
  return (
    <Summary>
      <SummaryRows>
        {order.bookings.map(({ id, resource, minutes }) => {
          const { courtMinor, surcharges, addOns } = courtSummary(price.lines, resource.id)
          return [
            <SummaryRow key={id}>
              <span>{t('checkout.courtLine', { resource: resource.name, minutes })}</span>
              <Figure>{money(courtMinor)}</Figure>
            </SummaryRow>,
            ...surcharges.map((line, index) => (
              <SummaryRow key={`${id}-surcharge-${String(index)}`}>
                <span>{line.label ?? t('checkout.surcharge')}</span>
                <Figure>{money(line.amountMinor)}</Figure>
              </SummaryRow>
            )),
            ...addOns.map((line) => {
              const addOn = addOnOf(line.addOnId)
              const name = addOn?.name ?? line.label ?? ''
              return (
                <SummaryRow key={`${id}-${line.addOnId ?? ''}`}>
                  <span>
                    {addOn?.unit === 'per_booking' && line.quantity > 1
                      ? t('checkout.addOnLine', { name, count: line.quantity })
                      : name}
                  </span>
                  <Figure>{money(line.amountMinor)}</Figure>
                </SummaryRow>
              )
            }),
          ]
        })}
        {benefit && (
          <SummaryRow>
            <span>{t('checkout.benefit.covers', { name: benefit.providerName })}</span>
            <Figure>{t('checkout.benefit.covered', { price: money(benefit.coveredMinor) })}</Figure>
          </SummaryRow>
        )}
        {credit && (
          <SummaryRow>
            <span>{t('checkout.credit.fromCredit')}</span>
            <Figure>{t('checkout.credit.drawn', { price: money(credit.drawMinor) })}</Figure>
          </SummaryRow>
        )}
      </SummaryRows>
      <Divider />
      <TotalRow>
        <Typography variant="subtitle1" component="span">
          {t(credit ? 'checkout.credit.rest' : benefit ? 'checkout.benefit.remainder' : 'checkout.total')}
        </Typography>
        <Typography variant="figure" component="span">
          <NumberGlide
            value={credit ? credit.restMinor : benefit ? benefit.remainderMinor : price.totalMinor}
            format={money}
            step={MINOR_PER_MAJOR}
          />
        </Typography>
      </TotalRow>
    </Summary>
  )
}
