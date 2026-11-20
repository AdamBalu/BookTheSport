import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { ErrorText, Field, Input, Label } from 'src/components/form/FormTextField.styles'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { CollapseAway } from 'src/components/motion/CollapseAway'
import { CardPaperButton } from 'src/components/PaperButton'
import { Section } from 'src/components/payment/Checkout.styles'

import { discountName } from './checkout.format'
import { CodeLine, CodeRow, CodeText } from './CodeField.styles'

import type { CheckoutTendersState } from './useCheckoutTenders'
import type { KeyboardEvent } from 'react'
import type { BookingPriceDto } from 'src/api/model'

type CodeFieldProps = {
  tenders: CheckoutTendersState
  price: BookingPriceDto
  voucherAccepted: boolean
  /** A pass covers the whole order, already when tapped (before the quote answers): the field folds away with the methods. */
  passCovers: boolean
}

// G-V8: the one field for a discount code and a voucher, with what is applied as rows below it. Enter applies the code
// and does not submit the checkout. The field folds away (CollapseAway) once both kinds are applied, or a pass leaves nothing for a code, and
// isn't there at a centre where no code could match anything.
export const CodeField = ({ tenders, price, voucherAccepted, passCovers }: CodeFieldProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const id = useId()
  const { discountCodes, voucherCodes } = useCentre().offers
  const { discount, voucher, pass } = price
  const { refusal, typed } = tenders
  const voucherRow = voucher !== null && (voucher.amountMinor > 0 || pass === null)
  const open =
    (discountCodes || voucherCodes) &&
    !(discount !== null && voucher !== null) &&
    !(pass !== null && price.remainderMinor === 0) &&
    !passCovers
  const apply = () => {
    void tenders.apply(voucherAccepted)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    apply()
  }
  return (
    <CollapseAway shown={open || discount !== null || voucherRow}>
      <Section>
        <CollapseAway shown={open}>
          <Field>
            <Label htmlFor={id}>{t('checkout.code.label')}</Label>
            <CodeRow>
              <Input
                id={id}
                fullWidth
                onSurface={false}
                value={typed}
                error={refusal !== null}
                autoComplete="off"
                onChange={(event) => {
                  tenders.type(event.target.value)
                }}
                onKeyDown={onKeyDown}
                inputProps={{ 'aria-describedby': refusal === null ? undefined : `${id}-error` }}
              />
              <CardPaperButton loading={tenders.checking} disabled={typed.trim() === ''} onClick={apply}>
                {t('checkout.code.apply')}
              </CardPaperButton>
            </CodeRow>
            {refusal !== null && (
              <ErrorText id={`${id}-error`} role="alert">
                {t(refusal)}
              </ErrorText>
            )}
          </Field>
        </CollapseAway>
        {(discount !== null || voucherRow) && (
          <ListSurface>
            {discount !== null && (
              <ListRow>
                <CodeText>
                  <CodeLine className="tnum">
                    {t('checkout.code.discountApplied', {
                      name: discountName(t, discount.label),
                      price: money(discount.amountMinor),
                    })}
                  </CodeLine>
                </CodeText>
                <Button variant="text" onClick={tenders.removeDiscount} aria-label={t('checkout.code.removeDiscount')}>
                  {t('checkout.code.remove')}
                </Button>
              </ListRow>
            )}
            {voucher !== null && voucherRow && (
              <ListRow>
                <CodeText>
                  <CodeLine className="tnum">
                    {t(voucher.last4 === null ? 'checkout.code.voucherAppliedPlain' : 'checkout.code.voucherApplied', {
                      last4: voucher.last4,
                      price: money(voucher.amountMinor),
                    })}
                  </CodeLine>
                  {voucher.reservedMinor > 0 ? (
                    <Typography variant="caption" component="p">
                      {t('checkout.code.reserved')}
                    </Typography>
                  ) : (
                    voucher.remainingAfterMinor > 0 && (
                      <Typography variant="caption" component="p" className="tnum">
                        {t('checkout.code.leftOn', { price: money(voucher.remainingAfterMinor) })}
                      </Typography>
                    )
                  )}
                </CodeText>
                <Button variant="text" onClick={tenders.removeVoucher} aria-label={t('checkout.code.removeVoucher')}>
                  {t('checkout.code.remove')}
                </Button>
              </ListRow>
            )}
          </ListSurface>
        )}
      </Section>
    </CollapseAway>
  )
}
