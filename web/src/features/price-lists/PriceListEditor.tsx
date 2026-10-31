import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'

import { DiscardChangesDialog } from 'src/components/DiscardChangesDialog'
import { SectionColumn } from 'src/components/SectionColumn'
import { useItemDialog } from 'src/components/useItemDialog'

import { ContentDialogs } from './ContentDialogs'
import { EditorAside } from './EditorAside'
import { FlowDialogs } from './FlowDialogs'
import { HeaderCard } from './HeaderCard'
import { ListBar } from './ListBar'
import { PriceGrid } from './PriceGrid'
import {
  indoorValue,
  priceListBody,
  priceListSchema,
  type PriceListValues,
  type SurchargeValues,
  surfaceValue,
  toPriceListValues,
} from './priceList.schema'
import { courtsDiffer, groupColumns, listLock, listState, matchingCourts, surfacesOf } from './priceLists.format'
import { PriceListsHeader } from './PriceListsHeader'
import { Cols } from './PriceListsView.styles'
import { ReadOnlyHeaderCard } from './ReadOnlyHeaderCard'
import { SportSelect } from './SportSelect'
import { SurchargesCard } from './SurchargesCard'
import { useListFlow } from './useListFlow'
import { usePriceListWrites } from './usePriceListWrites'

import type { BandTarget } from './BandDialog'
import type { ActivityDto, CustomerGroupDto, PriceListDto, PriceListSummaryDto, ResourceDto } from 'src/api/model'

type PriceListEditorProps = {
  list: PriceListDto
  lists: readonly PriceListSummaryDto[]
  activity: ActivityDto
  activities: readonly ActivityDto[]
  courts: readonly ResourceDto[]
  groups: readonly CustomerGroupDto[]
  today: string
  onActivity: (activityId: string) => void
  onList: (listId: string | null) => void
  onNew: () => void
}

// One list on screen (G6): a draft is edited and saved in place; a published list's first change makes it a
// superseding draft (from today at the earliest, "Dříve: …"); an archived list is read-only. Only "Uložit koncept"
// and "Zveřejnit změny" write; leaving unsaved changes asks first.
export const PriceListEditor = (props: PriceListEditorProps) => {
  const { list, lists, activity, activities, courts, groups, today, onActivity, onList, onNew } = props
  const { i18n } = useTranslation()
  const writes = usePriceListWrites(list)
  const pricedIds = new Set(list.rows.flatMap((row) => row.cells.map((cell) => cell.groupId)))
  const columns = groupColumns(groups, pricedIds)
  const { control, handleSubmit, formState, getValues, setValue } = useForm<PriceListValues>({
    resolver: zodResolver(priceListSchema),
    values: toPriceListValues(
      list,
      i18n.language,
      columns.map((group) => group.id),
    ),
  })
  useWatch({ control })
  const values = getValues()
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null)
  const [band, setBand] = useState<BandTarget | null>(null)
  const surchargeDialog = useItemDialog<SurchargeValues>()

  const lock = listLock(list, lists, today)
  const readOnly = lock !== null
  const dirty = formState.isDirty
  const superseding = list.status === 'published' && dirty
  const startsFromToday = superseding || (list.status === 'draft' && list.supersedesId !== null)
  const earliest = list.validFrom > today ? list.validFrom : today
  const validFrom = superseding && !formState.dirtyFields.validFrom ? earliest : values.validFrom
  const defaultGroup = columns.find((group) => group.isDefault) ?? columns[0]
  const filterShown = courtsDiffer(courts) || list.indoorFilter !== null || list.surfaceFilter !== null
  const matching = matchingCourts(courts, { indoor: indoorValue(values.indoor), surface: surfaceValue(values.surface) })
  const predecessor = superseding ? list : (lists.find((entry) => entry.id === list.supersedesId) ?? null)
  const parsed = priceListSchema.safeParse(values)
  const body = parsed.success ? priceListBody(values, validFrom) : null

  const flow = useListFlow({
    list,
    writes,
    form: { handleSubmit, getValues },
    dirty,
    validFrom,
    earliestValidFrom: startsFromToday ? today : null,
    defaultGroupId: defaultGroup?.id,
    onList,
  })
  const guard = (next: () => void) => {
    if (dirty) setPendingLeave(() => next)
    else next()
  }
  const surfaces = surfacesOf(courts)
  const state = listState(superseding ? 'draft' : list.status, dirty)

  return (
    <>
      <PriceListsHeader
        publish={{
          disabled: readOnly || values.rows.length === 0 || (list.status === 'published' && !dirty) || writes.pending,
          pending: flow.publishing && writes.pending,
          onPublish: () => void flow.askPublish(),
        }}
      />
      <SportSelect
        activities={activities}
        value={activity.id}
        onChange={(id) => {
          guard(() => {
            onActivity(id)
          })
        }}
      />
      <ListBar
        lists={lists}
        listId={list.id}
        state={state}
        today={today}
        save={{
          shown: list.status === 'draft' || dirty,
          disabled: !dirty,
          saving: writes.pending && !flow.publishing,
          onSave: () => void flow.onSave(),
        }}
        action={
          lock?.kind === 'archived' || lock?.kind === 'superseded'
            ? null
            : list.status === 'draft'
              ? 'delete'
              : 'archive'
        }
        onList={(id) => {
          guard(() => {
            onList(id)
          })
        }}
        onNew={() => {
          guard(onNew)
        }}
        onAction={() => {
          flow.setAction(list.status === 'draft' ? 'delete' : 'archive')
        }}
      />
      <Cols>
        <SectionColumn>
          {readOnly ? (
            <ReadOnlyHeaderCard list={list} />
          ) : (
            <HeaderCard
              control={control}
              validFrom={{
                value: validFrom,
                previously: superseding && validFrom !== list.validFrom ? list.validFrom : null,
                minDate: startsFromToday ? today : undefined,
                error: flow.problems.validFrom,
                onChange: (date) => {
                  flow.clearProblem('validFrom')
                  setValue('validFrom', date, { shouldDirty: true })
                },
              }}
              validTo={{
                error: flow.problems.validTo,
                onChange: () => {
                  flow.clearProblem('validTo')
                },
              }}
              filter={{
                shown: filterShown,
                surfaces,
                matching: matching.map((court) => court.name),
                error: formState.dirtyFields.indoor || formState.dirtyFields.surface ? undefined : flow.problems.filter,
              }}
            />
          )}
          {defaultGroup && (
            <PriceGrid
              control={control}
              setValue={setValue}
              columns={columns}
              defaultGroup={defaultGroup}
              unit={values.unit}
              readOnly={readOnly}
              disabled={writes.pending}
              flagMissing={flow.flagMissing}
              onEditRow={(index) => {
                setBand({ kind: 'edit', index })
              }}
              onAddBand={() => {
                setBand({ kind: 'addBand' })
              }}
              onAddDaySet={() => {
                setBand({ kind: 'addDaySet' })
              }}
            />
          )}
          <SurchargesCard control={control} readOnly={readOnly} onEdit={surchargeDialog.show} />
        </SectionColumn>
        <EditorAside
          lock={lock}
          onOpen={onList}
          preview={{ activity, courts: matching, groups: columns, body, today }}
          basis={{
            validFrom,
            validTo: values.validTo,
            weekdays: values.rows[0]?.weekdays ?? [],
            startMinute: values.rows[0]?.startMinute ?? 0,
          }}
        />
      </Cols>
      <ContentDialogs
        band={band}
        surcharge={surchargeDialog}
        values={values}
        setValue={setValue}
        courts={courts}
        surfaces={surfaces}
        onBandClose={() => {
          setBand(null)
        }}
      />
      <FlowDialogs
        flow={flow}
        name={values.name}
        listName={list.name}
        validFrom={validFrom}
        predecessor={predecessor}
        pending={writes.pending}
      />
      <DiscardChangesDialog
        open={pendingLeave !== null}
        onKeep={() => {
          setPendingLeave(null)
        }}
        onDiscard={() => {
          pendingLeave?.()
          setPendingLeave(null)
        }}
      />
    </>
  )
}
