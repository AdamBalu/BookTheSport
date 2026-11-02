import { createElement, type ReactNode } from 'react'

import { RECEPTION_CALENDAR_ROUTE } from 'src/app/routes'
import { CashIcon, PlusIcon, TicketIcon, WalletIcon } from 'src/components/icons/icons'

import type { NavigateFunction } from 'react-router'
import type { CentreModulesDto, CustomerCardDto, CustomerCreditDto } from 'src/api/model'

type CardActionContext = {
  navigate: NavigateFunction
  takePayment: () => void
  topUp: () => void
  sell: () => void
}

export type CardAction = {
  key: string
  labelKey: string
  icon: ReactNode
  // `credit` is undefined until it is read: an action that depends on it waits rather than flashes.
  visible: (card: CustomerCardDto, credit: CustomerCreditDto | undefined, modules: CentreModulesDto) => boolean
  onSelect: (card: CustomerCardDto, context: CardActionContext) => void
}

// §7.5: the card's quick-action row after "Check-in" (CheckInAction), in the drawn order (Přijmout platbu, Nová
// rezervace, Dobít kredit, Prodat produkt). Each later card adds its entry with its flow.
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
    visible: (_card, _credit, { reservations }) => reservations,
    // The calendar's next empty slot opens the dialog with this customer picked (§7.3, G-R26).
    onSelect: (card, { navigate }) => {
      void navigate(RECEPTION_CALENDAR_ROUTE, { state: { pickCustomerId: card.id } })
    },
  },
  {
    key: 'topUp',
    labelKey: 'creditDesk.topUp.title',
    icon: createElement(WalletIcon),
    // No presets and no custom amount: this centre has top-ups off and the card offers none (credit design §2.3).
    visible: (_card, credit) => !!credit && (credit.topUp.presetsMinor.length > 0 || credit.topUp.custom !== null),
    onSelect: (_card, { topUp }) => {
      topUp()
    },
  },
  {
    key: 'sell',
    labelKey: 'productSale.title',
    icon: createElement(TicketIcon),
    visible: (_card, _credit, { passes, vouchers }) => passes || vouchers,
    onSelect: (_card, { sell }) => {
      sell()
    },
  },
]
