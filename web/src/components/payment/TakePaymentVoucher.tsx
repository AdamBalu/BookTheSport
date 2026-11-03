import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Button } from 'src/components/Button'
import { CaptionError } from 'src/components/CaptionError'
import { Field, Input, Label } from 'src/components/form/FormTextField.styles'
import { formatLocalDate } from 'src/utils/localTime'
import { currencySymbol } from 'src/utils/money'

import { AmountField } from './AmountField'
import { AppliedList, AppliedRow, CodeRow, Section } from './TakePayment.styles'

import type { TakePayment } from './useTakePayment'

// G-V10: the code field with its refusals, then the checked voucher with what it holds and what is taken from it.
export const VoucherTender = ({ pay }: { pay: TakePayment }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { currency } = useCentre()
  const id = useId()
  const { voucher } = pay
  const { checked } = voucher
  if (checked === null)
    return (
      <Section>
        <Field>
          <Label htmlFor={id}>{t('takePayment.voucher.code')}</Label>
          <CodeRow>
            <Input
              id={id}
              value={voucher.code}
              onSurface
              error={voucher.refusal !== null}
              onChange={(event) => {
                voucher.setCode(event.target.value)
              }}
              inputProps={{
                autoComplete: 'off',
                spellCheck: false,
                'aria-invalid': voucher.refusal !== null,
                onKeyDown: (event: React.KeyboardEvent) => {
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  pay.checkVoucher()
                },
              }}
            />
            <SecondaryButton
              size="small"
              loading={voucher.checking}
              disabled={voucher.code.trim() === ''}
              onClick={pay.checkVoucher}
            >
              {t('takePayment.voucher.check')}
            </SecondaryButton>
          </CodeRow>
        </Field>
        {voucher.refusal && <CaptionError>{t(voucher.refusal)}</CaptionError>}
      </Section>
    )
  const available = money(checked.availableMinor)
  return (
    <Section>
      <AppliedList>
        <AppliedRow>
          <div className="grow">
            <Typography variant="subtitle1" component="span" className="tnum">
              {checked.last4 === null
                ? t('takePayment.voucher.appliedPlain')
                : t('takePayment.voucher.applied', { last4: checked.last4 })}
            </Typography>
            <Typography variant="caption" component="span" className="tnum">
              {checked.validUntil === null
                ? t('takePayment.voucher.leftNoDate', { amount: available })
                : t('takePayment.voucher.left', {
                    amount: available,
                    date: formatLocalDate(checked.validUntil, i18n.language, true),
                  })}
            </Typography>
          </div>
          <Button
            variant="text"
            size="small"
            onClick={() => {
              pay.toggleTender('voucher')
            }}
          >
            {t('takePayment.voucher.remove')}
          </Button>
        </AppliedRow>
      </AppliedList>
      <AmountField
        label={t('takePayment.fromVoucher')}
        value={pay.amountText('voucher')}
        unit={currencySymbol(currency, i18n.language)}
        invalid={pay.above || pay.voucherAbove}
        onChange={(text) => {
          pay.editAmount('voucher', text)
        }}
      />
      <Typography variant="caption" component="p" className="tnum">
        {t(voucher.heldBack ? 'takePayment.voucher.held' : 'takePayment.voucher.available', { amount: available })}
      </Typography>
      {pay.voucherAbove && <CaptionError>{t('takePayment.voucher.above', { amount: available })}</CaptionError>}
    </Section>
  )
}
