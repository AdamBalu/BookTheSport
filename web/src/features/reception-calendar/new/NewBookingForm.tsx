import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { deskBookingsCreateBodyAddOnsItemQuantityMax } from 'src/api/zod/reception-bookings/reception-bookings.zod'
import { useMoney } from 'src/centre/useMoney'
import { type AddOnItem, AddOnsList } from 'src/components/add-ons/AddOnsList'
import { AppDialog } from 'src/components/AppDialog'
import { AlertIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { formatBookingWhen, formatWindow } from 'src/utils/bookingFormat'
import { formatMinute } from 'src/utils/localTime'

import { CustomerSection } from './CustomerSection'
import { LengthField } from './LengthField'
import { defaultMinutes, deskStarts, fits, type NewBookingTarget, slotLimit, slotState } from './newBooking.model'
import { newBookingSchema, type NewBookingValues } from './newBooking.schema'
import { NewBookingSkeleton } from './NewBookingSkeleton'
import { PaymentCards } from './PaymentCards'
import { PriceRow } from './PriceRow'
import { SlotSection } from './SlotSection'
import { useDeskBookingSubmit } from './useDeskBookingSubmit'
import { useNewBookingDay } from './useNewBookingDay'
import { useNewBookingPrice } from './useNewBookingPrice'

import type { DeskPayment, ReceptionBookingDto } from 'src/api/model'

type NewBookingFormProps = {
  open: boolean
  target: NewBookingTarget
  onClose: () => void
  onCreated?: (booking: ReceptionBookingDto, payment: DeskPayment) => void
}

// screen-reception-new-booking (CAL-3, BKG-8, AUTH-5): the slot, the length, for whom, add-ons, the desk price and
// how it is paid, then "Vytvořit rezervaci" with the confirm interaction. A desk booking is confirmed at once and
// stays unpaid until payments can be recorded (§1.1).
export const NewBookingForm = ({ open, target, onClose, onCreated }: NewBookingFormProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const money = useMoney()
  const { control, handleSubmit, setValue, setError } = useForm<NewBookingValues>({
    resolver: zodResolver(newBookingSchema),
    defaultValues: {
      date: target.date,
      resourceId: target.resourceId ?? null,
      startsAt: target.startsAt ?? null,
      minutes: null,
      addOns: {},
      customer: target.customer ?? null,
      walkIn: null,
      payment: 'at_desk',
    },
  })
  const [date, resourceId, startsAt, chosenMinutes, addOns, customer, walkIn, payment] = useWatch({
    control,
    name: ['date', 'resourceId', 'startsAt', 'minutes', 'addOns', 'customer', 'walkIn', 'payment'],
  })

  const { activity, day, addOns: offered, failed, retry } = useNewBookingDay(target.activityId, date)
  const start = day && deskStarts(day).find((row) => row.startsAt === startsAt)
  const resource = activity?.resources.find((entry) => entry.id === resourceId)
  const limit = day && resourceId && start ? slotLimit(day, resourceId, start.minute) : null
  const fallback = activity ? defaultMinutes(activity.deskMinutes, limit, start?.minute ?? 0) : null
  const minutes = chosenMinutes === null ? fallback : Number(chosenMinutes)
  const chosenAddOns = Object.entries(addOns)
    .filter(([, quantity]) => quantity > 0)
    .map(([addOnId, quantity]) => ({ addOnId, quantity }))
  const quote =
    resourceId && start && startsAt && minutes !== null
      ? {
          activityId: target.activityId,
          resourceId,
          startsAt,
          minutes,
          addOns: chosenAddOns,
          customerProfileId: walkIn === null ? (customer?.id ?? null) : null,
        }
      : null
  const price = useNewBookingPrice({
    activityId: target.activityId,
    date,
    customerProfileId: walkIn === null ? (customer?.id ?? null) : null,
    chosen: customer !== null || walkIn !== null,
    request: quote,
  })
  const payLater = price.payLater
  const paid: DeskPayment = payment === 'pay_later' && payLater?.allowed === true ? 'pay_later' : 'at_desk'

  const { submit, pending, beat, takenSlot, changedTotal } = useDeskBookingSubmit({
    setValue,
    setError,
    slotLabel: { resource: resource?.name ?? '', time: start ? formatMinute(start.minute) : '' },
    onDone: (booking, done) => {
      onClose()
      enqueueSnackbar(
        t('receptionBooking.new.created', {
          resource: booking.resource.name,
          when: formatBookingWhen(booking.date, booking.startMinute, booking.endMinute, i18n.language),
        }),
        { variant: 'success' },
      )
      onCreated?.(booking, done)
    },
  })

  const taken = quote !== null && takenSlot === `${quote.resourceId}|${quote.startsAt}`
  const slotOk =
    day !== undefined &&
    quote !== null &&
    slotState(day, quote.resourceId, start?.minute ?? 0) === 'free' &&
    fits(limit, start?.minute ?? 0, quote.minutes) &&
    !taken

  const onSubmit = handleSubmit((values) => {
    const fingerprint = price.quote?.fingerprint
    if (!quote || !fingerprint) return
    submit({
      activityId: quote.activityId,
      resourceId: quote.resourceId,
      startsAt: quote.startsAt,
      minutes: quote.minutes,
      addOns: quote.addOns,
      payment: paid,
      expectedFingerprint: fingerprint,
      ...(values.walkIn ? { walkIn: values.walkIn } : { customerProfileId: values.customer?.id }),
    })
  })

  const addOnItems: AddOnItem[] = offered.map((addOn) => ({
    addOnId: addOn.id,
    name: addOn.name,
    unit: addOn.unit,
    priceMinor: addOn.priceMinor,
    ...(!addOn.onlineEnabled && { note: t('receptionBooking.new.deskOnly') }),
  }))

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t(walkIn === null ? 'receptionBooking.new.title' : 'receptionBooking.new.titleWalkIn')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('receptionBooking.new.submit')}
      submitting={pending}
      submitDisabled={!slotOk || !price.current}
      doneLabel={t('receptionBooking.new.submitDone')}
      done={beat.done}
      closeDisabled={pending || beat.done}
    >
      {!activity || !day ? (
        <NewBookingSkeleton failed={failed} onRetry={retry} />
      ) : (
        <>
          <SlotSection
            control={control}
            setValue={setValue}
            activity={activity}
            day={day}
            fromHeader={target.resourceId === undefined}
            taken={taken}
          />
          <LengthField
            control={control}
            lengths={activity.deskMinutes}
            limit={limit}
            startMinute={start?.minute ?? null}
            fallback={fallback}
          />
          <CustomerSection control={control} setValue={setValue} />
          {addOnItems.length > 0 && (
            <AddOnsList
              title={t('receptionBooking.new.addOns')}
              addOns={addOnItems}
              value={addOns}
              lines={(price.quote?.lines ?? []).flatMap((line) => (line.kind === 'add_on' ? [line] : []))}
              max={deskBookingsCreateBodyAddOnsItemQuantityMax}
              onChange={(next) => {
                setValue('addOns', next)
              }}
            />
          )}
          {changedTotal !== null && (
            <Notice tone="caution" role="status">
              <AlertIcon />
              <Typography variant="body1">
                {t('receptionBooking.new.priceChanged', { amount: money(changedTotal) })}
              </Typography>
            </Notice>
          )}
          {quote && start && (
            <PriceRow
              window={formatWindow(start.minute, start.minute + quote.minutes)}
              walkIn={walkIn !== null}
              groupNames={customer?.groups.map((group) => group.name) ?? []}
              quote={price.quote}
              error={price.error}
            />
          )}
          <PaymentCards
            control={control}
            activityName={activity.name}
            payLater={payLater}
            walkIn={walkIn !== null}
            value={paid}
          />
        </>
      )}
    </AppDialog>
  )
}
