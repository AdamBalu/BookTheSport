import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ArchivedTail } from 'src/components/ArchivedTail'
import { Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { CheckIcon, CourtIcon, SunIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { ListColumn, RowText, SelectRow } from 'src/components/SplitList.styles'
import { StatusBadge } from 'src/components/StatusBadge'
import { isOutdoorActivity } from 'src/utils/resourceLabel'

import { activityCaption } from './catalogue.format'

import type { ActivityDto, ResourceDto } from 'src/api/model'

type ActivityListProps = {
  activities: readonly ActivityDto[]
  archived: readonly ActivityDto[]
  resources: readonly ResourceDto[]
  selectedId: string
  onSelect: (activityId: string) => void
}

// Mockup .list[data-select-group="single"]: one sport chosen at a time, the sun for an all-outdoor sport; the
// archived sports below, behind "Archivované (N)" (G5).
export const ActivityList = ({ activities, archived, resources, selectedId, onSelect }: ActivityListProps) => {
  const { t } = useTranslation()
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
        {isOutdoorActivity(activity.id, resources) ? <SunIcon /> : <CourtIcon />}
        <RowText>
          <Typography variant="subtitle1" component="span" noWrap>
            {activity.name}
          </Typography>
          <Typography variant="caption">{activityCaption(activity, t)}</Typography>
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
