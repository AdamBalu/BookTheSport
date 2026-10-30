import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { LockIcon } from 'src/components/icons/icons'

import type { NewBookingValues } from './newBooking.schema'
import type { DeskPayLaterDto, DeskPayment } from 'src/api/model'

type PaymentCardsProps = {
  control: Control<NewBookingValues>
  activityName: string
  // null while no customer is chosen yet.
  payLater: DeskPayLaterDto | null
  walkIn: boolean
  // The payment the create sends: pay later falls back to now when it is not allowed.
  value: DeskPayment
}

// "Zaplatit teď" / "Zaplatit později" as paper cards (mockup .card.tap.selectable; D6, G-R17). v1 records no
// payment: now only makes the charge due at once, "Na recepci"; later is offered where BKG-5 allows it and says why, or
// is locked with why not.
export const PaymentCards = ({ control, activityName, payLater, walkIn, value }: PaymentCardsProps) => {
  const { t, i18n } = useTranslation()
  const allowed = payLater?.allowed === true
  const laterCaption = !payLater
    ? t('receptionBooking.new.payLaterPick')
    : !payLater.allowed
      ? t(walkIn ? 'receptionBooking.new.payLaterNoWalkIn' : 'receptionBooking.new.payLaterNoCustomer')
      : payLater.reason === 'group'
        ? t('receptionBooking.new.payLaterGroup', { name: payLater.groupName ?? '' })
        : payLater.reason === 'trusted'
          ? t('receptionBooking.new.payLaterTrusted')
          : t('receptionBooking.new.payLaterActivity', { activity: activityName.toLocaleLowerCase(i18n.language) })
  return (
    <Controller
      name="payment"
      control={control}
      render={({ field }) => (
        <ChoiceGroup
          name={field.name}
          label={t('receptionBooking.new.payment')}
          srOnlyLabel
          raised
          options={[
            {
              value: 'at_desk',
              title: t('receptionBooking.new.payNow'),
              caption: t('receptionBooking.new.payNowCaption'),
            },
            {
              value: 'pay_later',
              title: t('receptionBooking.new.payLater'),
              caption: laterCaption,
              disabled: !allowed,
              ...(!allowed && { icon: <LockIcon /> }),
            },
          ]}
          value={value}
          onChange={field.onChange}
          onBlur={field.onBlur}
        />
      )}
    />
  )
}
