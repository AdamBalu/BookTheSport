import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { StudentIcon } from 'src/components/icons/icons'
import { formatLocalDate } from 'src/utils/localTime'

import { documentStatusTone } from './documentStatus.format'
import { Grow, StatusCard } from './ProfileView.styles'

import type { MyDocumentStatusDto } from 'src/api/model'

export const DocumentStatusRow = ({ status }: { status: MyDocumentStatusDto }) => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const tone = documentStatusTone(status, timezone)
  const group = status.groupName
  const date = status.validUntil && formatLocalDate(status.validUntil, i18n.language, true)
  const label = date
    ? t(`account.profile.documentStatus.${tone === 'expired' ? 'expired' : 'until'}`, { group, date })
    : group

  return (
    <StatusCard tone={tone}>
      <StudentIcon aria-hidden />
      <Grow>
        <Typography variant="subtitle1" component="p">
          {label}
        </Typography>
        <Typography variant="caption" component="p">
          {t(`account.profile.documentStatus.note.${tone}`)}
        </Typography>
      </Grow>
    </StatusCard>
  )
}
