import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { MoneyLine } from 'src/components/booking-fees/FeeDialogParts.styles'
import { CaptionError } from 'src/components/CaptionError'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { AmountField } from 'src/components/payment/AmountField'
import { CashFigures } from 'src/components/payment/CashFigures'
import { RefundCard, Section } from 'src/components/payment/TakePayment.styles'
import { TenderTiles } from 'src/components/payment/TenderTiles'
import { AppSelect } from 'src/components/select/AppSelect'
import { currencySymbol } from 'src/utils/money'

import { useProductCopy } from './useProductCopy'

import type { ProductSale } from './useProductSale'

type ProductSaleFormProps = { sale: ProductSale; creditMinor: number | null }

// G-V9: the product, what it gives, the same tiles as "Přijmout platbu", and only what has to be typed: alone, a method
// takes the whole price, so cash asks what was handed over; together, each has its amount.
export const ProductSaleForm = ({ sale, creditMinor }: ProductSaleFormProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const copy = useProductCopy()
  const { timezone } = useCentre()
  const unit = currencySymbol(copy.currency, i18n.language)
  const { product } = sale
  const several = sale.tenders.length > 1
  const label = t('productSale.product')
  return (
    <>
      <FieldFrame label={label}>
        <AppSelect
          field
          onSurface
          label={label}
          sheetTitle={label}
          placeholder={t('productSale.choose')}
          value={product?.id ?? null}
          options={copy.options(sale.products)}
          onChange={sale.choose}
        />
      </FieldFrame>
      {product && (
        <>
          {product.startChoice && sale.validFrom !== null && (
            <DatePickerField
              onSurface
              label={t('productSale.validFrom')}
              value={sale.validFrom}
              minDate={product.startChoice.earliest}
              maxDate={product.startChoice.latest ?? undefined}
              timezone={timezone}
              onChange={sale.pickStart}
            />
          )}
          <RefundCard>
            {copy.lines(product, sale.holdings, sale.dates).map((line) => (
              <Typography key={line} variant="caption" component="p" className="tnum">
                {line}
              </Typography>
            ))}
            {sale.dates?.laterThanChosen === true && (
              <Typography variant="caption" component="p" className="tnum">
                {t('productSale.startsLater', { date: copy.date(sale.dates.startsOn) })}
              </Typography>
            )}
          </RefundCard>
          <TenderTiles
            tiles={sale.tiles}
            creditMinor={creditMinor}
            isPicked={sale.isPicked}
            onToggle={sale.toggleTender}
          />
          {several &&
            sale.tiles
              .filter(({ tender }) => sale.isPicked(tender))
              .sort((a, b) => Number(b.tender === 'credit') - Number(a.tender === 'credit'))
              .map(({ tender, labelKey, amountLabelKey }) => (
                <Section key={tender}>
                  <AmountField
                    label={t(amountLabelKey ?? labelKey)}
                    value={sale.amountText(tender)}
                    unit={unit}
                    invalid={sale.above || (tender === 'credit' && sale.creditAbove)}
                    onChange={(text) => {
                      sale.editAmount(tender, text)
                    }}
                  />
                  {tender === 'credit' && (
                    <Typography variant="caption" component="p" className="tnum">
                      {t('takePayment.creditAvailable', { amount: money(creditMinor ?? 0) })}
                    </Typography>
                  )}
                </Section>
              ))}
          {sale.isPicked('cash') && (
            <Section>
              <AmountField
                label={t('takePayment.tendered')}
                value={sale.tendered}
                unit={unit}
                invalid={sale.tooLittle}
                onChange={sale.setTendered}
              />
              <CashFigures row={sale.previewOf('cash')} />
            </Section>
          )}
          {!several && sale.isPicked('card_terminal') && (
            <Typography variant="caption" component="p">
              {t('takePayment.terminalCaption')}
            </Typography>
          )}
          {!several && sale.isPicked('credit') && (
            <Typography variant="caption" component="p" className="tnum">
              {t('takePayment.creditAvailable', { amount: money(creditMinor ?? 0) })}
            </Typography>
          )}
          {sale.creditAbove && (
            <CaptionError>{t('errors.CREDIT_INSUFFICIENT', { amount: money(creditMinor ?? 0) })}</CaptionError>
          )}
          {sale.above && <CaptionError>{t('productSale.above')}</CaptionError>}
          {sale.tooLittle && <CaptionError>{t('takePayment.tooLittle')}</CaptionError>}
          {sale.previewFailed && <CaptionError>{t('takePayment.previewFailed')}</CaptionError>}
          {sale.restMinor > 0 && sale.tenders.length > 0 && (
            <MoneyLine>
              <span className="muted">{t('productSale.rest')}</span>
              <Typography variant="subtitle1" component="span" className="tnum">
                {money(sale.restMinor)}
              </Typography>
            </MoneyLine>
          )}
        </>
      )}
    </>
  )
}
