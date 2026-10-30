import { createElement, type ReactNode } from 'react'

import { RECEPTION_CALENDAR_ROUTE } from 'src/app/routes'
import { PlusIcon } from 'src/components/icons/icons'

import type { NavigateFunction } from 'react-router'
import type { CustomerCardDto } from 'src/api/model'

export type CardAction = {
  key: string
  labelKey: string
  icon: ReactNode
  visible: (card: CustomerCardDto) => boolean
  onSelect: (card: CustomerCardDto, navigate: NavigateFunction) => void
}

// §7.5: the card's quick-action row, in the drawn order (Check-in, Přijmout platbu, Nová rezervace, Dobít kredit,
// Prodat permanentku). Each later card adds its entry with its flow; until then the row is hidden (D2).
export const cardActions: readonly CardAction[] = [
  {
    key: 'newBooking',
    labelKey: 'receptionCalendar.newBooking',
    icon: createElement(PlusIcon),
    visible: () => true,
    // The calendar's next empty slot opens the dialog with this customer picked (§7.3, G-R26).
    onSelect: (card, navigate) => {
      void navigate(RECEPTION_CALENDAR_ROUTE, { state: { pickCustomerId: card.id } })
    },
  },
]
