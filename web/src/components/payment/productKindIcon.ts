import { GiftIcon, MembershipIcon, TicketIcon } from 'src/components/icons/icons'

import type { ProductKind } from 'src/api/model'

// A product's icon, wherever it is named (G-V5, G-V6, G-V7).
export const PRODUCT_KIND_ICON: Record<ProductKind, typeof TicketIcon> = {
  pass: TicketIcon,
  membership: MembershipIcon,
  gift_voucher: GiftIcon,
}
