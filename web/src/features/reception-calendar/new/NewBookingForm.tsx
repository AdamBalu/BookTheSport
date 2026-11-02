import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { deskBookingsCreateBodyCourtsItemAddOnsItemQuantityMax } from 'src/api/zod/reception-bookings/reception-bookings.zod'
import { useMoney } from 'src/centre/useMoney'
import { type AddOnItem, AddOnsList } from 'src/components/add-ons/AddOnsList'
import { AppDialog } from 'src/components/AppDialog'
import { AlertIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { Notice } from 'src/components/Notice'
import { formatBookingWhen, formatCourtNames, formatWindow } from 'src/utils/bookingFormat'
import { formatMinute } from 'src/utils/localTime'

import { CustomerSection } from './CustomerSection'
import { LengthField } from './LengthField'
import { courtsLimit, courtState, defaultMinutes, deskStarts, fits, type NewBookingTarget } from './newBooking.model'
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

// screen-reception-new-booking (CAL-3, BKG-8, AUTH-5): the courts and start, the length, for whom, add-ons, the desk
// price and how it is paid, then "Vytvořit rezervaci" with the confirm interaction. Several courts make one order with
// one booking per court; the chosen add-ons go with each court. A desk booking is confirmed at once and stays unpaid
// until payments can be recorded (§1.1).
export const NewBookingForm = ({ open, target, onClose, onCreated }: NewBookingFormProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const money = useMoney()
  const { control, handleSubmit, setValue, setError } = useForm<NewBookingValues>({
    resolver: zodResolver(newBookingSchema),
    defaultValues: {
      date: target.date,
      resourceIds: target.resourceId ? [target.resourceId] : [],
      startsAt: target.startsAt ?? null,
      minutes: null,
      addOns: {},
      customer: target.customer ?? null,
      walkIn: null,
      payment: 'at_desk',
    },
  })
  const [date, resourceIds, startsAt, chosenMinutes, addOns, customer, walkIn, payment] = useWatch({
    control,
    name: ['date', 'resourceIds', 'startsAt', 'minutes', 'addOns', 'customer', 'walkIn', 'payment'],
  })

  const { activity, day, addOns: offered, failed, retrying, retry } = useNewBookingDay(target.activityId, date)
  const holding = useSkeletonHold(!activity || !day)
  const start = day && deskStarts(day).find((row) => row.startsAt === startsAt)
  // In the activity's display order, whatever order they were picked in.
  const picked = activity?.resources.filter((entry) => resourceIds.includes(entry.id)) ?? []
  const pickedIds = picked.map((entry) => entry.id)
  const limit = day && start ? courtsLimit(day, pickedIds, start.minute) : null
  const fallback = activity ? defaultMinutes(activity.deskMinutes, limit, start?.minute ?? 0) : null
  const minutes = chosenMinutes === null ? fallback : Number(chosenMinutes)
  const chosenAddOns = Object.entries(addOns)
    .filter(([, quantity]) => quantity > 0)
    .map(([addOnId, quantity]) => ({ addOnId, quantity }))
  const quote =
    picked.length > 0 && start && startsAt && minutes !== null
      ? {
          activityId: target.activityId,
          courts: pickedIds.map((resourceId) => ({ resourceId, addOns: chosenAddOns })),
          startsAt,
          minutes,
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

  const { submit, pending, beat, takenCourts, changedTotal } = useDeskBookingSubmit({
    setValue,
    setError,
    slotLabel: (ids) => ({
      resource: formatCourtNames(
        picked.filter((entry) => ids.includes(entry.id)).map((entry) => entry.name),
        i18n.language,
      ),
      time: start ? formatMinute(start.minute) : '',
    }),
    onDone: (booking, done) => {
      onClose()
      enqueueSnackbar(
        t('receptionBooking.new.created', {
          count: booking.siblings.length + 1,
          resource: [booking.resource.name, ...booking.siblings.map((sibling) => sibling.resourceName)].join(', '),
          when: formatBookingWhen(booking.date, booking.startMinute, booking.endMinute, i18n.language),
        }),
        { variant: 'success' },
      )
      onCreated?.(booking, done)
    },
  })

  const justTaken = takenCourts?.startsAt === startsAt ? takenCourts.resourceIds : []
  const slotOk =
    day !== undefined &&
    quote !== null &&
    pickedIds.every((id) => courtState(day, id, start?.minute ?? 0, justTaken) === 'free') &&
    fits(limit, start?.minute ?? 0, quote.minutes)

  const onSubmit = handleSubmit((values) => {
    const fingerprint = price.quote?.fingerprint
    if (!quote || !fingerprint) return
    submit({
      activityId: quote.activityId,
      courts: quote.courts,
      startsAt: quote.startsAt,
      minutes: quote.minutes,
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
      submitLabel={t('receptionBooking.new.submit', { count: Math.max(picked.length, 1) })}
      submitting={pending}
      submitDisabled={!slotOk || !price.current}
      doneLabel={t('receptionBooking.new.submitDone')}
      done={beat.done}
      closeDisabled={pending || beat.done}
    >
      {holding || !activity || !day ? (
        <LateSkeleton>
          <NewBookingSkeleton failed={failed} retrying={retrying} onRetry={retry} />
        </LateSkeleton>
      ) : (
        <>
          <SlotSection
            control={control}
            setValue={setValue}
            activity={activity}
            day={day}
            fromHeader={target.resourceId === undefined}
            justTaken={justTaken}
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
              title={t(picked.length > 1 ? 'receptionBooking.new.addOnsEach' : 'receptionBooking.new.addOns')}
              addOns={addOnItems}
              value={addOns}
              lines={(price.quote?.courts[0]?.lines ?? []).flatMap((line) => (line.kind === 'add_on' ? [line] : []))}
              max={deskBookingsCreateBodyCourtsItemAddOnsItemQuantityMax}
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
              window={[
                formatWindow(start.minute, start.minute + quote.minutes),
                ...(picked.length > 1 ? [t('receptionBooking.new.courtCount', { count: picked.length })] : []),
              ].join(' · ')}
              courts={picked}
              minutes={quote.minutes}
              walkIn={walkIn !== null}
              groupNames={customer?.groups.map((group) => group.name) ?? []}
              quote={price.quote}
              unpriced={price.unpriced}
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
