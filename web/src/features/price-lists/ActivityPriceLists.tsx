import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, Typography } from '@mui/material'

import { usePriceListsGet, usePriceListsGetAll } from 'src/api/endpoints/price-lists/price-lists'
import { useCentre } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, PlusIcon, TagIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { StateView } from 'src/components/StateView'
import { centreToday } from 'src/utils/localTime'

import { EditorSkeleton } from './EditorSkeleton'
import { NewPriceListDialog } from './NewPriceListDialog'
import { PriceListEditor } from './PriceListEditor'
import { isClosed, PAGE_SIZE } from './priceLists.format'
import { PriceListsHeader } from './PriceListsHeader'
import { SportSelect } from './SportSelect'

import type { ActivityDto, CustomerGroupDto, PriceListSummaryDto, ResourceDto } from 'src/api/model'

type ActivityPriceListsProps = {
  activity: ActivityDto
  activities: readonly ActivityDto[]
  courts: readonly ResourceDto[]
  groups: readonly CustomerGroupDto[]
  onActivity: (activityId: string) => void
}

// The list in force today first, else the first open one, else the latest ended or archived one.
const defaultList = (lists: readonly PriceListSummaryDto[], today: string) =>
  lists.find(
    (list) =>
      list.status === 'published' && list.validFrom <= today && (list.validTo === null || list.validTo >= today),
  ) ??
  lists.find((list) => !isClosed(list, today)) ??
  lists.at(-1)

// One sport's price lists: the list chosen in the dropdown (G1) in the editor, or the empty state (G8).
export const ActivityPriceLists = ({ activity, activities, courts, groups, onActivity }: ActivityPriceListsProps) => {
  const { t } = useTranslation()
  const today = centreToday(useCentre().timezone)
  const lists = usePriceListsGetAll({ activityId: activity.id, includeArchived: true, pageSize: PAGE_SIZE })
  const [listId, setListId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const summaries = lists.data?.data ?? []
  // A list just created is chosen by its id even before the sport's lists are re-read.
  const selectedId = listId ?? defaultList(summaries, today)?.id
  const list = usePriceListsGet(selectedId ?? '', { query: { enabled: selectedId !== undefined } })
  const holding = useSkeletonHold(
    !list.isSuccess && !list.isError && !lists.isError && !(lists.isSuccess && selectedId === undefined),
  )
  const sportSelect = <SportSelect activities={activities} value={activity.id} onChange={onActivity} />
  const newDialog = (
    <NewPriceListDialog
      open={creating}
      activity={activity}
      lists={summaries}
      basedOn={selectedId ?? null}
      groups={groups}
      onClose={() => {
        setCreating(false)
      }}
      onCreated={setListId}
    />
  )
  const startNew = () => {
    setCreating(true)
  }

  if (lists.isError || list.isError)
    return (
      <>
        <PriceListsHeader />
        {sportSelect}
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('priceLists.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button
              loading={lists.isFetching || list.isFetching}
              onClick={() => {
                void lists.refetch()
                void list.refetch()
              }}
            >
              {t('common.action.reload')}
            </Button>
          }
        />
      </>
    )
  if (lists.isSuccess && selectedId === undefined)
    return (
      <>
        <PriceListsHeader />
        {sportSelect}
        <Card>
          <EmptyBlock>
            <TagIcon />
            <Typography variant="subtitle1">{t('priceLists.empty.noList', { activity: activity.name })}</Typography>
            <Button size="small" startIcon={<PlusIcon />} onClick={startNew}>
              {t('priceLists.new')}
            </Button>
          </EmptyBlock>
        </Card>
        {newDialog}
      </>
    )
  if (holding || !list.isSuccess)
    return (
      <>
        <PriceListsHeader publish={{ disabled: true, pending: false, onPublish: () => undefined }} />
        {sportSelect}
        <LateSkeleton>
          <EditorSkeleton />
        </LateSkeleton>
      </>
    )
  return (
    <>
      <PriceListEditor
        key={list.data.id}
        list={list.data}
        lists={summaries}
        activity={activity}
        activities={activities}
        courts={courts}
        groups={groups}
        today={today}
        onActivity={onActivity}
        onList={setListId}
        onNew={startNew}
      />
      {newDialog}
    </>
  )
}
