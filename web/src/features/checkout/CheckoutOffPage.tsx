import { HoldCountdown } from 'src/components/hold/HoldCountdown'
import { MainColumn, Page, SideCard } from 'src/components/payment/Checkout.styles'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'

import { BookingSummaryCard } from './BookingSummaryCard'
import { CheckoutStateCard } from './CheckoutStateCard'

import type { BookingLineDto, HeldOrderDto } from 'src/api/model'

type CheckoutOffPageProps = {
  order: HeldOrderDto
  lines: BookingLineDto[]
  left: number
  title?: string
  message: string
  to: string
  onLeave: () => void
}

// A checkout that cannot finish: the hold ran out (G15, G40) or nothing can settle the order (G-B4). The booking stays
// on the page, dimmed.
export const CheckoutOffPage = ({ order, lines, left, title, message, to, onLeave }: CheckoutOffPageProps) => (
  <Page>
    <CheckoutTitle onBack={onLeave} to={to} />
    <MainColumn>
      <BookingSummaryCard order={order} lines={lines} off />
    </MainColumn>
    <SideCard>
      <HoldCountdown left={left} courts={order.bookings.length} />
      <CheckoutStateCard title={title} message={message} to={to} onLeave={onLeave} />
    </SideCard>
  </Page>
)
