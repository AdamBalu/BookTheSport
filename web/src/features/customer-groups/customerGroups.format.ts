import { formatDate } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { formatMmdd } from 'src/utils/localTime'

import type { TFunction } from 'i18next'
import type { CustomerGroupDto, GroupValidityDto } from 'src/api/model'

const SEPARATOR = ' · '

// A centre has at most 20 active groups (they are price-list columns); one page holds them and the archived ones.
export const GROUP_LIST = { includeArchived: true, pageSize: 200 }

// "Do 30. 6. 2027", "Do 30. 6. každého roku", "12 měsíců od přidání"; under `previous` the dialog's "Dříve: …".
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

// The archived row's caption (G10): "Ručně · 12 měsíců od přidání · 7 členů".
export const archivedCaption = (group: CustomerGroupDto, language: string, t: TFunction) =>
  [
    t(`customerGroups.joinRule.${group.joinRule}`),
    validityText(group.validity, language, t),
    t('customerGroups.members', { count: group.memberCount }),
  ].join(SEPARATOR)

export const sameValidity = (a: GroupValidityDto, b: GroupValidityDto) =>
  a.kind === b.kind && a.untilDate === b.untilDate && a.untilMmdd === b.untilMmdd && a.months === b.months
