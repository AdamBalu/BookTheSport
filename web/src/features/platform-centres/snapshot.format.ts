import { dateLocale } from 'src/components/date/dayjs'
import { formatCalendarDate, formatClockTime } from 'src/utils/calendarDate'

import type { TFunction } from 'i18next'
import type { CentreSnapshotDto, PlatformCentreDto } from 'src/api/model'

const BYTES_PER_MEGABYTE = 1_000_000
const SMALLEST_MEGABYTES = 0.1
const WHOLE_MEGABYTES_FROM = 10

// "48 MB", "0,5 MB": a tenth of a megabyte under ten, so a small centre's archive never reads as 0 MB.
const formatSize = (bytes: number, language: string) => {
  const megabytes = Math.max(bytes / BYTES_PER_MEGABYTE, SMALLEST_MEGABYTES)
  return new Intl.NumberFormat(dateLocale(language), {
    style: 'unit',
    unit: 'megabyte',
    maximumFractionDigits: megabytes < WHOLE_MEGABYTES_FROM ? 1 : 0,
  }).format(megabytes)
}

// A backup in the restore dialog (mockup state 3): "29. 10. 2026 · 22:10" over "Ruční export · 48 MB", on the
// centre's clock.
export const snapshotChoice = (
  snapshot: CentreSnapshotDto,
  centre: PlatformCentreDto,
  language: string,
  t: TFunction,
) => {
  const kind = t(`platform.restore.kind.${snapshot.kind}`)
  return {
    value: snapshot.id,
    title: t('platform.restore.when', {
      date: formatCalendarDate(snapshot.createdAt, centre.timezone, language),
      time: formatClockTime(snapshot.createdAt, centre.timezone, language),
    }),
    caption:
      snapshot.byteSize === null
        ? kind
        : t('platform.restore.detail', { kind, size: formatSize(snapshot.byteSize, language) }),
  }
}
