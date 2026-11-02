import { formatMinute, wallClock } from 'src/utils/localTime'

import type { TFunction } from 'i18next'
import type { EntryNoteDto, EntryOptionDto, EntryRowDto, EntryTakeDto } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

type EntryCopy = { t: TFunction; date: (day: string) => string }

export const entryClock = (iso: string, timezone: string) => formatMinute(wallClock(iso, timezone).minute)

export const optionKey = ({ membershipId, passId, allowanceId }: EntryOptionDto) =>
  membershipId ?? `${passId ?? ''}|${allowanceId ?? ''}`

export const optionIds = ({
  membershipId,
  passId,
  allowanceId,
}: EntryOptionDto): Pick<EntryTakeDto, 'membershipId' | 'passId' | 'allowanceId'> =>
  membershipId ? { membershipId } : { passId: passId ?? undefined, allowanceId: allowanceId ?? undefined }

const membershipOption = (option: EntryOptionDto, { t, date }: EntryCopy): AppSelectOption => {
  const until = option.validUntil === null ? null : date(option.validUntil)
  return {
    value: optionKey(option),
    label: option.name,
    ...(until !== null && {
      caption: t('entries.option.membershipCaption', { date: until }),
      fieldLabel: t('entries.option.membershipField', { name: option.name, date: until }),
    }),
  }
}

const passOption = (option: EntryOptionDto, { t, date }: EntryCopy): AppSelectOption => {
  const left = { n: option.available, granted: option.granted }
  const named = { name: option.name, activity: option.activityName }
  return {
    value: optionKey(option),
    label: t('entries.option.pass', named),
    caption:
      option.validUntil === null
        ? t('entries.option.passCaptionOpen', left)
        : t('entries.option.passCaption', { ...left, date: date(option.validUntil) }),
    fieldLabel: t('entries.option.passField', { ...named, n: option.available }),
  }
}

export const selectOption = (option: EntryOptionDto, copy: EntryCopy) =>
  option.kind === 'membership' ? membershipOption(option, copy) : passOption(option, copy)

export const rowCaption = (row: EntryRowDto, t: TFunction) =>
  row.membershipName ??
  t('entries.today.rowCaption', { pass: row.passName, activity: row.activityName, n: row.remaining })

export const noteText = ({ kind, groupName, date: day }: EntryNoteDto, { t, date }: EntryCopy) => {
  if (kind === 'document_unverified' || (kind === 'document_expired' && day === null))
    return t('checkIn.reason.documentUnverified', { group: groupName })
  if (day === null) return t('checkIn.confirmation.valid', { group: groupName })
  return kind === 'document_expired'
    ? t('checkIn.reason.documentExpired', { group: groupName, date: date(day) })
    : t('checkIn.confirmation.until', { group: groupName, date: date(day) })
}
