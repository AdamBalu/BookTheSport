import { validityText } from 'src/utils/groupValidity'

import type { TFunction } from 'i18next'
import type { CustomerGroupDto, GroupValidityDto } from 'src/api/model'

const SEPARATOR = ' · '

// The archived row's caption (G10): "Ručně · 12 měsíců od přidání · 7 členů".
export const archivedCaption = (group: CustomerGroupDto, language: string, t: TFunction) =>
  [
    t(`customerGroups.joinRule.${group.joinRule}`),
    validityText(group.validity, language, t),
    t('customerGroups.members', { count: group.memberCount }),
  ].join(SEPARATOR)

export const sameValidity = (a: GroupValidityDto, b: GroupValidityDto) =>
  a.kind === b.kind && a.untilDate === b.untilDate && a.untilMmdd === b.untilMmdd && a.months === b.months
