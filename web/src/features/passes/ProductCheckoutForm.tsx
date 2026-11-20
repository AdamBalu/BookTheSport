import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { z } from 'zod'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { PASSES_ROUTE } from 'src/app/routes'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { InfoIcon, LockIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import {
  Actions,
  Divider,
  Figure,
  FormPage,
  GatewayNote,
  MainColumn,
  Section,
  SideCard,
  Summary,
  SummaryRow,
  SummaryRows,
  TotalRow,
} from 'src/components/payment/Checkout.styles'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'
import { TermsConsent } from 'src/components/payment/TermsConsent'
import { useCheckoutMethod } from 'src/components/payment/useCheckoutMethod'
import { useMethodOptions } from 'src/components/payment/useMethodOptions'
import { formatLocalDate } from 'src/utils/localTime'

import { DebtNote } from './DebtNote'
import { OffSale } from './OffSale'
import { ProductCard } from './ProductCard'
import { ProductCreditTile } from './ProductCreditTile'
import { useChosenStart } from './useChosenStart'
import { useProductOrder } from './useProductOrder'

import type { MyShopProductDto, PaymentChannel } from 'src/api/model'

const consentSchema = z.object({ acceptTerms: z.boolean() })
type ConsentValues = z.infer<typeof consentSchema>

const ANY_CHANNEL: PaymentChannel = 'all'

// The product checkout's form (G-V6): the booking checkout's composition without a hold. Credit's tile above the gateway's
// where credit can pay: not chosen while it pays a part, chosen when it pays it all, and then no other method is needed.
// What is left is display only; the server compares the draw (409 CREDIT_CHANGED) and takes its own figure.
export const ProductCheckoutForm = ({ product }: { product: MyShopProductDto }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone, paymentsTestMode } = useCentre()
  const start = useChosenStart(product)
  const wallet = useWalletGetWallet()
  const order = useProductOrder()
  const { creditDrawMinor: draw, priceMinor: price, gatewayOffered } = product
  const covers = draw === price
  const [creditChoice, setCreditChoice] = useState<boolean | null>(null)
  const creditOn = draw > 0 && (creditChoice ?? covers)
  const method = useCheckoutMethod(gatewayOffered ? ['gateway'] : [], null)
  const methodOptions = useMethodOptions(method)
  const { control, handleSubmit } = useForm<ConsentValues>({
    resolver: zodResolver(consentSchema),
    defaultValues: { acceptTerms: false },
  })
  const accepted = useWatch({ control, name: 'acceptTerms' })
  const { refusal, termsVersion, starting } = order
  const whole = creditOn && covers
  const part = creditOn && !covers
  const payMinor = creditOn ? price - draw : price
  const debtMinor = Math.max(wallet.data?.debtMinor ?? 0, order.owedMinor)
  const blocked = refusal === 'blocked' || refusal === 'blockedLimit' || debtMinor > 0

  if (refusal === 'offSale') return <OffSale />

  const submit = () => {
    order.buy({
      productId: product.id,
      channel: method.channel ?? ANY_CHANNEL,
      acceptTermsVersion: termsVersion,
      creditMinor: creditOn ? draw : null,
      validFrom: start.validFrom,
    })
  }

  return (
    <FormPage noValidate onSubmit={(event) => void handleSubmit(submit)(event)}>
      <CheckoutTitle to={PASSES_ROUTE} />
      <MainColumn>
        <ProductCard product={product} dates={start.dates} />
        {product.startChoice && start.validFrom !== null && (
          <Section>
            <DatePickerField
              label={t('passes.checkout.validFromLabel')}
              value={start.validFrom}
              minDate={product.startChoice.earliest}
              maxDate={product.startChoice.latest ?? undefined}
              timezone={timezone}
              onChange={start.pick}
            />
            {start.dates?.laterThanChosen === true && (
              <Typography variant="caption" component="p" className="tnum">
                {t('passes.checkout.startsLater', {
                  date: formatLocalDate(start.dates.startsOn, i18n.language, true),
                })}
              </Typography>
            )}
          </Section>
        )}
        {debtMinor > 0 && <DebtNote debtMinor={debtMinor} />}
        {(refusal === 'blocked' || refusal === 'blockedLimit') && debtMinor === 0 && (
          <Notice tone="caution" role="status">
            <InfoIcon />
            <span>{t(refusal === 'blocked' ? 'payOnline.blocked' : 'passes.checkout.blockedLimit')}</span>
          </Notice>
        )}
        {refusal === 'overlap' && (
          <Notice tone="caution" role="status">
            <InfoIcon />
            <span>{t('passes.checkout.overlap')}</span>
          </Notice>
        )}
        <Section>
          <Typography variant="subtitle1" component="h2">
            {t('checkout.payment')}
          </Typography>
          {draw > 0 && (
            <ProductCreditTile
              balanceMinor={wallet.data?.balanceMinor ?? draw}
              drawMinor={draw}
              on={creditOn}
              locked={!gatewayOffered}
              onChange={setCreditChoice}
            />
          )}
          {gatewayOffered && !whole && (
            <ChoiceGroup
              name="channel"
              label={t('checkout.payment')}
              srOnlyLabel
              raised
              stacked={draw > 0}
              stackOnPhone
              spanOdd
              options={methodOptions}
              value={method.chosen}
              onChange={(value) => {
                method.choose(value as PaymentChannel)
              }}
            />
          )}
        </Section>
      </MainColumn>
      <SideCard>
        <Summary>
          {part && (
            <>
              <SummaryRows>
                <SummaryRow>
                  <span>{product.name}</span>
                  <Figure>{money(price)}</Figure>
                </SummaryRow>
                <SummaryRow>
                  <span>{t('passes.checkout.fromCredit')}</span>
                  <Figure>−{money(draw)}</Figure>
                </SummaryRow>
              </SummaryRows>
              <Divider />
            </>
          )}
          <TotalRow>
            <Typography variant="subtitle1" component="span">
              {t(part ? 'passes.checkout.remainder' : 'checkout.total')}
            </Typography>
            <Typography variant="figure" component="span" className="tnum">
              {money(part ? payMinor : price)}
            </Typography>
          </TotalRow>
        </Summary>
        {termsVersion !== null && <TermsConsent control={control} name="acceptTerms" />}
        {refusal === 'gatewayDown' && (
          <Notice tone="caution" role="status">
            <InfoIcon />
            <span>{t('checkout.gatewayDown')}</span>
          </Notice>
        )}
        <Actions>
          <Button type="submit" fullWidth loading={starting} disabled={blocked || (termsVersion !== null && !accepted)}>
            {whole
              ? t('passes.checkout.payByCredit', { price: money(price) })
              : t(paymentsTestMode ? 'payOnline.simulate' : 'checkout.pay', { price: money(payMinor) })}
          </Button>
          {!whole && !blocked && (
            <GatewayNote variant="caption" component="p">
              <LockIcon />
              {t(paymentsTestMode ? 'payOnline.simulateNote' : 'checkout.payNote')}
            </GatewayNote>
          )}
        </Actions>
      </SideCard>
    </FormPage>
  )
}
