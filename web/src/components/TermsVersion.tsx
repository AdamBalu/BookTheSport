import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { formatCalendarDate } from 'src/utils/calendarDate'

import type { PublicTermsDto } from 'src/api/model'

// "Verze 3 · platí od 1. 11. 2026" (screen-public-text); an imported text without a date shows the version only.
export const TermsVersion = ({ terms }: { terms: PublicTermsDto }) => {
  const { t, i18n } = useTranslation()
  const centre = useCentre()
  const { version, updatedAt } = terms
  return (
    <Typography variant="caption" component="p">
      {updatedAt
        ? t('centreText.versionSince', { version, date: formatCalendarDate(updatedAt, centre.timezone, i18n.language) })
        : t('centreText.version', { version })}
    </Typography>
  )
}
