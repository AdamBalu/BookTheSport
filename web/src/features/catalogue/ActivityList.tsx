import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { ArchivedTail } from 'src/components/ArchivedTail'
import { Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { CheckIcon } from 'src/components/icons/icons'
import { SportIcon } from 'src/components/icons/SportIcon'
import { ListSurface } from 'src/components/ListSurface.styles'
import { ListColumn, RowText, SelectRow } from 'src/components/SplitList.styles'
import { StatusBadge } from 'src/components/StatusBadge'

import { activityCaption } from './catalogue.format'

import type { ActivityDto } from 'src/api/model'

type ActivityListProps = {
  activities: readonly ActivityDto[]
  archived: readonly ActivityDto[]
  selectedId: string
  onSelect: (activityId: string) => void
}

// Mockup .list[data-select-group="single"]: one sport chosen at a time, each with its own icon; the archived
// sports below, behind "Archivované (N)" (G5).
export const ActivityList = ({ activities, archived, selectedId, onSelect }: ActivityListProps) => {
  const { t } = useTranslation()
  const { reservations } = useCentreModules()
  const row = (activity: ActivityDto) => {
    const isArchived = activity.archivedAt !== null
    return (
      <SelectRow key={activity.id} archived={isArchived}>
        <HiddenInput
          type="radio"
          name="catalogue-activity"
          value={activity.id}
          checked={activity.id === selectedId}
          onChange={() => {
            onSelect(activity.id)
          }}
        />
        <SportIcon preset={activity.sportPreset} />
        <RowText>
          <Typography variant="subtitle1" component="span" noWrap>
            {activity.name}
          </Typography>
          {reservations && <Typography variant="caption">{activityCaption(activity, t)}</Typography>}
        </RowText>
        {isArchived ? (
          <StatusBadge tone="neutral">{t('catalogue.archivedBadge')}</StatusBadge>
        ) : (
          <Check round aria-hidden>
            <CheckIcon />
          </Check>
        )}
      </SelectRow>
    )
  }
  return (
    <ListColumn role="radiogroup" aria-label={t('catalogue.listLabel')}>
      <ListSurface>{activities.map(row)}</ListSurface>
      <ArchivedTail count={archived.length} holdsSelection={archived.some((activity) => activity.id === selectedId)}>
        {archived.map(row)}
      </ArchivedTail>
    </ListColumn>
  )
}
