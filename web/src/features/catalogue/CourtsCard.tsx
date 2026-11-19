import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useResourcesGetAll } from 'src/api/endpoints/catalogue/catalogue'
import { ArchivedTail } from 'src/components/ArchivedTail'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { BuildingIcon, ChevronRightIcon, CourtIcon, PlusIcon, SunIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'
import { RowText } from 'src/components/SplitList.styles'
import { StatusBadge } from 'src/components/StatusBadge'
import { isMultiPurpose } from 'src/utils/resourceLabel'

import { CATALOGUE_PAGE_SIZE, resourceCaption, servesActivity } from './catalogue.format'
import { Badges, EmptyNote, ItemButton } from './ResourcesView.styles'

import type { ActivityDto, ResourceDto } from 'src/api/model'

type CourtsCardProps = {
  activity: ActivityDto
  activities: readonly ActivityDto[]
  resources: readonly ResourceDto[]
  onOpen: (resource: ResourceDto | null) => void
}

// Mockup "Kurty pro <sport>": the sport's courts with their attributes (RES-8), the season badge (RES-3) and, for a
// multi-purpose court, the sports it serves (RES-1); archived courts behind "Archivované (N)" (G5).
export const CourtsCard = ({ activity, activities, resources, onOpen }: CourtsCardProps) => {
  const { t } = useTranslation()
  const withArchived = useResourcesGetAll({
    activityId: activity.id,
    includeArchived: true,
    pageSize: CATALOGUE_PAGE_SIZE,
  })
  const courts = resources.filter(servesActivity(activity.id))
  const archived = (withArchived.data?.data ?? []).filter((resource) => resource.archivedAt !== null)
  const editable = activity.archivedAt === null

  const row = (resource: ResourceDto) => {
    const multi = isMultiPurpose(resource)
    const isArchived = resource.archivedAt !== null
    return (
      <ItemButton
        key={resource.id}
        archived={isArchived}
        onClick={() => {
          onOpen(resource)
        }}
      >
        {resource.indoor || multi ? <BuildingIcon /> : <SunIcon />}
        <RowText>
          <Typography variant="subtitle1" component="span" noWrap>
            {resource.name}
          </Typography>
          <Typography variant="caption">{resourceCaption(resource, t)}</Typography>
        </RowText>
        <Badges>
          {isArchived && <StatusBadge tone="neutral">{t('catalogue.archivedBadge')}</StatusBadge>}
          {!isArchived && resource.season && <StatusBadge tone="neutral">{t('catalogue.courts.seasonal')}</StatusBadge>}
          {!isArchived &&
            multi &&
            activities
              .filter((served) => resource.activityIds.includes(served.id))
              .map((served) => (
                <StatusBadge key={served.id} tone="accent">
                  {served.name}
                </StatusBadge>
              ))}
        </Badges>
        <ChevronRightIcon />
      </ItemButton>
    )
  }

  return (
    <SectionCard
      title={t('catalogue.courts.title', { activity: activity.name })}
      aside={
        editable && (
          <Button
            variant="text"
            size="small"
            startIcon={<PlusIcon />}
            onClick={() => {
              onOpen(null)
            }}
          >
            {t('catalogue.courts.add')}
          </Button>
        )
      }
    >
      {courts.length === 0 ? (
        <EmptyBlock>
          <CourtIcon />
          <Typography variant="caption" component="p">
            {t('catalogue.courts.empty')}
          </Typography>
        </EmptyBlock>
      ) : (
        <ListSurface>{courts.map(row)}</ListSurface>
      )}
      {withArchived.isError ? (
        <EmptyNote role="alert">{t('catalogue.courts.archivedError')}</EmptyNote>
      ) : (
        <ArchivedTail count={archived.length}>{archived.map(row)}</ArchivedTail>
      )}
      {courts.some(isMultiPurpose) && (
        <Typography variant="caption" component="p">
          {t('catalogue.courts.multiNote')}
        </Typography>
      )}
    </SectionCard>
  )
}
