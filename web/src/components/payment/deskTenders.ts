import { CardIcon, CashIcon, GiftIcon, WalletIcon } from 'src/components/icons/icons'

import type { CentreModulesDto, DeskTender } from 'src/api/model'

type DeskTenderTile = {
  tender: DeskTender
  icon: typeof CashIcon
  labelKey: string
  // The amount field's own label, whatever else is picked (G-KC5: "Z kreditu").
  amountLabelKey: string | null
  captionKey: string | null
  // Money handed over above the sum, which the api answers the change for.
  takesTendered: boolean
}

// The methods the desk records, in the order they are drawn. A later card adds its tender as one more entry here.
export const DESK_TENDER_TILES: readonly DeskTenderTile[] = [
  {
    tender: 'cash',
    icon: CashIcon,
    labelKey: 'takePayment.tender.cash',
    amountLabelKey: null,
    captionKey: null,
    takesTendered: true,
  },
  {
    tender: 'card_terminal',
    icon: CardIcon,
    labelKey: 'takePayment.tender.card_terminal',
    amountLabelKey: null,
    captionKey: 'takePayment.terminalCaption',
    takesTendered: false,
  },
  {
    tender: 'credit',
    icon: WalletIcon,
    labelKey: 'takePayment.tender.credit',
    amountLabelKey: 'takePayment.fromCredit',
    captionKey: null,
    takesTendered: false,
  },
  {
    tender: 'voucher',
    icon: GiftIcon,
    labelKey: 'takePayment.tender.voucher',
    amountLabelKey: 'takePayment.fromVoucher',
    captionKey: null,
    takesTendered: false,
  },
]

// Whether this centre has the method at all: cash and the terminal need no module.
export const deskTenderOn = (
  tender: DeskTender,
  { credit, vouchers }: Pick<CentreModulesDto, 'credit' | 'vouchers'>,
) => (tender === 'credit' ? credit : tender === 'voucher' ? vouchers : true)
