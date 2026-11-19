import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { MoneyLine, Tight } from 'src/components/booking-fees/FeeDialogParts.styles'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { TagIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { Section } from 'src/components/payment/TakePayment.styles'
import { TakePaymentSaved } from 'src/components/payment/TakePaymentSaved'
import { useOpenKey } from 'src/components/useOpenKey'

import { ProductSaleForm } from './ProductSaleForm'
import { useProductCopy } from './useProductCopy'
import { type ProductSale, useProductSale } from './useProductSale'
import { VoucherPrintButton } from './VoucherPrintButton'

import type { ShopProductDto } from 'src/api/model'

type SellProductDialogProps = {
  open: boolean
  customerId: string
  customerName: string
  // What credit can draw; null where it can't be read, so no tile.
  creditMinor: number | null
  onClose: () => void
  // The sale went through; the dialog stays on what it shows afterwards.
  onSold?: () => void
}

const Saved = ({ sale, product }: { sale: ProductSale; product: ShopProductDto | null }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const copy = useProductCopy()
  const { saved, holdings } = sale
  if (saved === null) return null
  const { membership, pass, voucher } = saved
  const current = holdings?.vouchers.find(({ id }) => id === voucher?.id) ?? voucher
  const ready = current?.state !== 'preparing' && current?.hasPdf === true
  return (
    <>
      <Tight>
        <MoneyLine>
          <Typography variant="subtitle1" component="span">
            {product?.name}
          </Typography>
          <Typography variant="subtitle1" component="span" className="tnum">
            {money(product?.priceMinor ?? 0)}
          </Typography>
        </MoneyLine>
        {membership && (
          <MoneyLine>
            <span className="muted">{t('productSale.saved.valid')}</span>
            <span className="tnum">{`${copy.date(membership.startsOn)} – ${copy.date(membership.endsOn)}`}</span>
          </MoneyLine>
        )}
        {pass?.state === 'upcoming' && (
          <MoneyLine>
            <span className="muted">{t('productSale.saved.valid')}</span>
            <span className="tnum">
              {pass.validUntil === null
                ? t('productSale.startsOn', { date: copy.date(pass.validFrom) })
                : `${copy.date(pass.validFrom)} – ${copy.date(pass.validUntil)}`}
            </span>
          </MoneyLine>
        )}
      </Tight>
      <TakePaymentSaved saved={saved.payments} noTotal />
      {current &&
        (!ready ? (
          <Typography variant="caption" component="p">
            {t('productSale.saved.preparing')}
          </Typography>
        ) : (
          <VoucherPrintButton voucherId={current.id} last4={current.last4} />
        ))}
    </>
  )
}

const Body = ({ open, customerId, customerName, creditMinor, onClose, onSold }: SellProductDialogProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const sale = useProductSale({ open, customerId, creditMinor, onSold })
  const { saved, product } = sale
  const nothing = sale.shop.isSuccess && sale.products.length === 0
  const finished = saved !== null || nothing || sale.shop.isError
  const holding = useSkeletonHold(sale.shop.isPending)
  const content = () => {
    if (saved) return <Saved sale={sale} product={product} />
    if (holding)
      return (
        <LateSkeleton>
          <Section aria-hidden>
            <Skeleton variant="rounded" height={72} />
          </Section>
        </LateSkeleton>
      )
    if (sale.shop.isError) return <WarnNote>{t('productSale.loadFailed')}</WarnNote>
    if (nothing)
      return (
        <EmptyBlock dense>
          <TagIcon />
          <Typography component="p">{t('productSale.nothing')}</Typography>
        </EmptyBlock>
      )
    return <ProductSaleForm sale={sale} creditMinor={creditMinor} />
  }
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('productSale.title')}
      titleNote={
        <Typography variant="caption" component="span">
          {customerName}
        </Typography>
      }
      onSubmit={(event) => {
        event.preventDefault()
        sale.submit()
      }}
      submitLabel={
        sale.takingMinor === null
          ? t('productSale.submitPlain')
          : t('productSale.submit', { amount: money(sale.takingMinor) })
      }
      doneLabel={t('productSale.done')}
      done={saved !== null}
      submitting={sale.saving}
      submitDisabled={!sale.canSubmit}
      noSubmit={nothing || sale.shop.isError}
      closeDisabled={sale.saving}
      cancelLabel={finished ? t('common.action.close') : undefined}
      width={mockupTokens.receptionCalendar.dialogWidth}
      sheetOnPhone
    >
      {sale.refusal === 'company_incomplete' && saved === null && (
        <WarnNote>{t('productSale.companyIncomplete')}</WarnNote>
      )}
      {sale.refusal === 'not_on_sale' && saved === null && <WarnNote>{t('errors.PRODUCT_NOT_ON_SALE')}</WarnNote>}
      {sale.creditShortMinor !== null && saved === null && (
        <WarnNote>{t('errors.CREDIT_INSUFFICIENT', { amount: money(sale.creditShortMinor) })}</WarnNote>
      )}
      {content()}
    </AppDialog>
  )
}

// G-V9, one dialog for all three kinds (D4), from the customer's card. Each open is one sale: a fresh draft and one
// `clientRequestId`, so a double tap answers with the first answer.
export const SellProductDialog = (props: SellProductDialogProps) => <Body key={useOpenKey(props.open)} {...props} />
