import { validityText } from 'src/utils/groupValidity'

import type { TFunction } from 'i18next'
import type { CustomerGroupDto, GroupValidityDto } from 'src/api/model'

const SEPARATOR = ' · '

// A membership group's dates come from what each customer bought (G-V12).
export const groupValidityText = (group: CustomerGroupDto, language: string, t: TFunction) =>
  group.joinRule === 'membership' ? t('customerGroups.validity.membership') : validityText(group.validity, language, t)

// The archived row's caption (G10): "Ručně · 12 měsíců od přidání · 7 členů".
export const archivedCaption = (group: CustomerGroupDto, language: string, t: TFunction) =>
  [
    t(`customerGroups.joinRule.${group.joinRule}`),
    groupValidityText(group, language, t),
    t('customerGroups.members', { count: group.memberCount }),
  ].join(SEPARATOR)

export const sameValidity = (a: GroupValidityDto, b: GroupValidityDto) =>
  a.kind === b.kind && a.untilDate === b.untilDate && a.untilMmdd === b.untilMmdd && a.months === b.months
