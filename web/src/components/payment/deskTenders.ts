import { CardIcon, CashIcon } from 'src/components/icons/icons'

import type { DeskTender } from 'src/api/model'

type DeskTenderTile = {
  tender: DeskTender
  icon: typeof CashIcon
  labelKey: string
  captionKey: string | null
  // Money handed over above the sum, which the api answers the change for.
  takesTendered: boolean
}

// The methods the desk records, in the order they are drawn. A later card adds its tender as one more entry here.
export const DESK_TENDER_TILES: readonly DeskTenderTile[] = [
  { tender: 'cash', icon: CashIcon, labelKey: 'takePayment.tender.cash', captionKey: null, takesTendered: true },
  {
    tender: 'card_terminal',
    icon: CardIcon,
    labelKey: 'takePayment.tender.card_terminal',
    captionKey: 'takePayment.terminalCaption',
    takesTendered: false,
  },
]
