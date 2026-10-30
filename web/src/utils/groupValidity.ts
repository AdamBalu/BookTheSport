import { formatDate } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { formatMmdd } from 'src/utils/localTime'

import type { TFunction } from 'i18next'
import type { GroupValidityDto } from 'src/api/model'

// "Do 30. 6. 2027", "Do 30. 6. každého roku", "12 měsíců od přidání"; under `previous` the group dialog's "Dříve: …".
export const validityText = (
  validity: GroupValidityDto,
  language: string,
  t: TFunction,
  set: 'validity' | 'previous' = 'validity',
) => {
  const key = `customerGroups.${set}.${validity.kind}`
  if (validity.kind === 'until_date' && validity.untilDate !== null) {
    return t(key, { date: formatDate(dayjs(validity.untilDate), language) })
  }
  if (validity.kind === 'yearly' && validity.untilMmdd !== null) return t(key, { date: formatMmdd(validity.untilMmdd) })
  if (validity.kind === 'months') return t(key, { count: validity.months ?? 0 })
  return t(key)
}
