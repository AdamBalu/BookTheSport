import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { useInstantText } from 'src/common/useInstantText'
import { formatLocalDate, formatMinute, wallClock } from 'src/utils/localTime'

import { actorText, objectText, rowDetail } from './auditLog.format'
import { actionIcon } from './auditLog.icons'
import { auditObjectRoute } from './auditLog.routes'

import type { AuditLogRowDto } from 'src/api/model'

// One log row as the table and the phone's cards both read it, on the centre's clock.
export const useAuditRowText = () => {
  const { t, i18n } = useTranslation()
  const { timezone, currency } = useCentre()
  const when = useInstantText(timezone)
  const instant = (iso: string) => when(iso, { absolute: true })
  const timeOrInstant = (iso: string, sameDayAs: string | null) => {
    const clock = wallClock(iso, timezone)
    const sameDay = sameDayAs !== null && wallClock(sameDayAs, timezone).date === clock.date
    return sameDay ? formatMinute(clock.minute) : instant(iso)
  }
  return (row: AuditLogRowDto) => ({
    time: instant(row.at),
    actor: actorText(row.actor, t),
    action: t(`auditLog.action.${row.action}`),
    Icon: actionIcon(row.action),
    detail: rowDetail(row, {
      t,
      language: i18n.language,
      currency,
      instant,
      timeOrInstant,
      localDate: (date) => formatLocalDate(date, i18n.language, true),
    }),
    object: objectText(row, t),
    to: auditObjectRoute(row.object),
  })
}
