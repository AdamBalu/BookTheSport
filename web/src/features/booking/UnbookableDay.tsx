import { Alternatives } from './Alternatives'
import { BlockedCard, ClosedCard } from './DayNotices'
import { SoldOutCard } from './SoldOutCard'

import type { AlternativesDto, DayMeDto, DayState, NearestTimeDto } from 'src/api/model'

type UnbookableDayProps = {
  activityId: string
  date: string
  state: DayState
  alternatives: AlternativesDto | null
  me: DayMeDto | null
  linkTo: (nearest: NearestTimeDto) => string
}

// A day with nothing to pick, the same in both modes: sold out (watch + alternatives, screen-booking-full-day) or
// closed (G4; the api sends alternatives only for sold-out days, so a closed day has none).
export const UnbookableDay = ({ activityId, date, state, alternatives, me, linkTo }: UnbookableDayProps) => (
  <>
    {me?.blocked && <BlockedCard blocked={me.blocked} />}
    {state === 'sold_out' ? (
      <SoldOutCard key={date} activityId={activityId} date={date} watch={me?.watch ?? null} />
    ) : (
      <ClosedCard date={date} />
    )}
    {alternatives && <Alternatives activityId={activityId} date={date} alternatives={alternatives} linkTo={linkTo} />}
  </>
)
