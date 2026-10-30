import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { courtSummary } from './checkout.format'
import { Divider, Figure, Summary, SummaryRow, SummaryRows, TotalRow } from './CheckoutView.styles'

import type { BookingPriceDto, HeldOrderDto } from 'src/api/model'

// The order summary from the quote alone: per court "Kurt 2 · 60 min", its surcharges (D3) and its chosen add-ons,
// then the order total gliding to each quote (G38: one group of rows per court).
export const PriceSummary = ({ order, price }: { order: HeldOrderDto; price: BookingPriceDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const addOnOf = (addOnId: string | null) => order.addOns.find((addOn) => addOn.addOnId === addOnId)
  return (
    <Summary>
      <SummaryRows>
        {order.bookings.map(({ id, resource }) => {
          const { courtMinor, surcharges, addOns } = courtSummary(price.lines, resource.id)
          return [
            <SummaryRow key={id}>
              <span>{t('checkout.courtLine', { resource: resource.name, minutes: order.minutes })}</span>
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
      </SummaryRows>
      <Divider />
      <TotalRow>
        <Typography variant="subtitle1" component="span">
          {t('checkout.total')}
        </Typography>
        <Typography variant="figure" component="span">
          <NumberGlide value={price.totalMinor} format={money} step={MINOR_PER_MAJOR} />
        </Typography>
      </TotalRow>
    </Summary>
  )
}
