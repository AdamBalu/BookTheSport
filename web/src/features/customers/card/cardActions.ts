import { createElement, type ReactNode } from 'react'

import { RECEPTION_CALENDAR_ROUTE } from 'src/app/routes'
import { CashIcon, PlusIcon } from 'src/components/icons/icons'

import type { NavigateFunction } from 'react-router'
import type { CustomerCardDto } from 'src/api/model'

type CardActionContext = { navigate: NavigateFunction; takePayment: () => void }

export type CardAction = {
  key: string
  labelKey: string
  icon: ReactNode
  visible: (card: CustomerCardDto) => boolean
  onSelect: (card: CustomerCardDto, context: CardActionContext) => void
}

// §7.5: the card's quick-action row after "Check-in" (CheckInAction), in the drawn order (Přijmout platbu, Nová
// rezervace, Dobít kredit, Prodat permanentku). Each later card adds its entry with its flow.
export const cardActions: readonly CardAction[] = [
  {
    key: 'takePayment',
    labelKey: 'takePayment.title',
    icon: createElement(CashIcon),
    visible: () => true,
    onSelect: (_card, { takePayment }) => {
      takePayment()
    },
  },
  {
    key: 'newBooking',
    labelKey: 'receptionCalendar.newBooking',
    icon: createElement(PlusIcon),
    visible: () => true,
    // The calendar's next empty slot opens the dialog with this customer picked (§7.3, G-R26).
    onSelect: (card, { navigate }) => {
      void navigate(RECEPTION_CALENDAR_ROUTE, { state: { pickCustomerId: card.id } })
    },
  },
]
