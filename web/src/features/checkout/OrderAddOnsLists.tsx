import { useTranslation } from 'react-i18next'

import { AddOnsList } from 'src/components/add-ons/AddOnsList'

import { courtSummary } from './checkout.format'
import { ADD_ON_MAX_QUANTITY, type CheckoutValues } from './checkout.schema'

import type { ReactNode } from 'react'
import type { BookingLineDto, HeldOrderDto } from 'src/api/model'

type OrderAddOnsListsProps = {
  order: HeldOrderDto
  gone: string[]
  value: CheckoutValues['addOns']
  lines: BookingLineDto[]
  onChange: (value: CheckoutValues['addOns']) => void
  children?: ReactNode
}

// The add-ons per court of the order (§18.3): "Doplňky" for one court, "Doplňky · Kurt 2" per court for several
// (G38). An add-on that stopped being offered on a court (`gone`, "<bookingId>:<addOnId>") is no longer listed there;
// `children` lead the first list (the note about it).
export const OrderAddOnsLists = ({ order, gone, value, lines, onChange, children }: OrderAddOnsListsProps) => {
  const { t } = useTranslation()
  if (order.addOns.length === 0) return children
  const several = order.bookings.length > 1
  return order.bookings.map(({ id, resource }, index) => (
    <AddOnsList
      key={id}
      title={several ? t('checkout.addOnsFor', { resource: resource.name }) : t('checkout.addOns')}
      addOns={order.addOns.filter(({ addOnId }) => !gone.includes(`${id}:${addOnId}`))}
      value={value[id] ?? {}}
      lines={courtSummary(lines, resource.id).addOns}
      max={ADD_ON_MAX_QUANTITY}
      onChange={(quantities) => {
        onChange({ ...value, [id]: quantities })
      }}
    >
      {index === 0 && children}
    </AddOnsList>
  ))
}
