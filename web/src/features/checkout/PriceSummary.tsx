import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { Divider, Figure, Summary, SummaryRow, SummaryRows, TotalRow } from 'src/components/payment/Checkout.styles'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { courtSummary, discountName } from './checkout.format'

import type { BookingBenefitPriceDto, BookingPriceDto, HeldOrderDto } from 'src/api/model'

// The order summary from the quote alone: per court "Kurt 2 · 60 min", its surcharges (D3) and its chosen add-ons,
// then the order total gliding to each quote (G38: one group of rows per court). With cards, what they cover and what
// is left replace the total (G-B3): the lines stay at the full price, and the figures are the quote's. `credit`: part of
// it comes from credit, and what is left closes the summary (G-KC3); with credit paying all of it, the total stands. The
// tenders follow in their fixed order, and with a pass or a voucher what they leave closes the summary (G-V8).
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
  const { discount, pass, voucher } = price
  const tendered = pass !== null || voucher !== null
  const addOnOf = (addOnId: string | null) => order.addOns.find((addOn) => addOn.addOnId === addOnId)
  const passCourts = () => {
    if (pass === null || pass.courts.length === order.bookings.length) return null
    const covers = ({ resource }: (typeof order.bookings)[number]) =>
      pass.courts.some((court) => court.resourceId === resource.id)
    return order.bookings
      .filter(covers)
      .map(({ resource }) => resource.name)
      .join(', ')
  }
  const courts = passCourts()
  const closingMinor = credit ? credit.restMinor : tendered ? price.remainderMinor : null
  const closingLabel = () => {
    if (closingMinor === 0 && tendered) return 'checkout.tender.nothingLeft'
    if (closingMinor !== null) return 'checkout.credit.rest'
    return benefit ? 'checkout.benefit.remainder' : 'checkout.total'
  }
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
        {discount && (
          <SummaryRow>
            <span>{discountName(t, discount.label)}</span>
            <Figure>{t('checkout.tender.off', { price: money(discount.amountMinor) })}</Figure>
          </SummaryRow>
        )}
        {pass && (
          <SummaryRow>
            <span>
              {t(courts === null ? 'checkout.pass.line' : 'checkout.pass.lineCourts', {
                courts,
                uses: t('checkout.pass.usesCount', { count: pass.usesNeeded }),
              })}
            </span>
            <Figure>{t('checkout.tender.off', { price: money(pass.coveredMinor) })}</Figure>
          </SummaryRow>
        )}
        {voucher && voucher.amountMinor > 0 && (
          <SummaryRow>
            <span>{t('checkout.tender.voucher')}</span>
            <Figure>{t('checkout.tender.off', { price: money(voucher.amountMinor) })}</Figure>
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
          {t(closingLabel())}
        </Typography>
        <Typography variant="figure" component="span">
          <NumberGlide
            value={closingMinor ?? (benefit ? benefit.remainderMinor : price.totalMinor)}
            format={money}
            step={MINOR_PER_MAJOR}
          />
        </Typography>
      </TotalRow>
    </Summary>
  )
}
