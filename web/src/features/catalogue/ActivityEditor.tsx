import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'

import { useActivitiesUpdate } from 'src/api/endpoints/catalogue/catalogue'
import { DiscardChangesDialog } from 'src/components/DiscardChangesDialog'
import { SectionColumn } from 'src/components/SectionColumn'
import { Split } from 'src/components/SplitList.styles'
import { useItemDialog } from 'src/components/useItemDialog'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { ActivityHeader } from './ActivityHeader'
import { ActivityList } from './ActivityList'
import {
  activitySettingsSchema,
  type ActivitySettingsValues,
  settingsBody,
  toSettingsValues,
} from './activitySettings.schema'
import { AddOnDialog } from './AddOnDialog'
import { AddOnsCard } from './AddOnsCard'
import { BookableCard } from './BookableCard'
import { lengthsBetween } from './catalogue.format'
import { CatalogueHeader } from './CatalogueHeader'
import { CourtsCard } from './CourtsCard'
import { GranularityCard } from './GranularityCard'
import { NewActivityDialog } from './NewActivityDialog'
import { PaymentCard } from './PaymentCard'
import { PickModeCard } from './PickModeCard'
import { ResourceDialog } from './ResourceDialog'
import { useActivityArchive } from './useActivityArchive'
import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { ActivityDto, AddOnDto, ResourceDto } from 'src/api/model'

type ActivityEditorProps = {
  summary: string
  activities: readonly ActivityDto[]
  archived: readonly ActivityDto[]
  resources: readonly ResourceDto[]
  selected: ActivityDto
  onSelect: (activityId: string) => void
}

// The selected sport's settings save together with "Uložit změny"; courts, add-ons and the sport's name save in
// their dialogs. Switching or archiving a sport with unsaved settings asks first (D6).
export const ActivityEditor = ({
  summary,
  activities,
  archived,
  resources,
  selected,
  onSelect,
}: ActivityEditorProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCatalogueRefresh()
  const save = useActivitiesUpdate()
  const nameDialog = useItemDialog<ActivityDto>()
  const resourceDialog = useItemDialog<ResourceDto>()
  const addOnDialog = useItemDialog<AddOnDto>()
  const archiveToggle = useActivityArchive()
  // What waits for "Zahodit" while the settings have unsaved changes (D6).
  const [pending, setPending] = useState<(() => void) | null>(null)
  const everyActivity = [...activities, ...archived]
  const form = useForm<ActivitySettingsValues>({
    resolver: zodResolver(activitySettingsSchema),
    values: toSettingsValues(selected),
  })
  const { control, getValues, setValue, setError, handleSubmit, reset, trigger, formState } = form

  const guarded = (action: () => void) => {
    if (formState.isDirty) setPending(() => action)
    else action()
  }
  const select = (activityId: string) => {
    if (activityId === selected.id) return
    guarded(() => {
      // Two sports may share every setting, so the form is reset explicitly, not by the new `values`.
      const next = everyActivity.find((activity) => activity.id === activityId)
      reset(next ? toSettingsValues(next) : undefined)
      onSelect(activityId)
    })
  }
  // The selection is pinned first: the default (first active) sport would otherwise change under an archive.
  const toggleArchive = () => {
    guarded(() => {
      reset()
      onSelect(selected.id)
      archiveToggle(selected)
    })
  }
  // A new slot snaps the lengths up to its multiples; the offered lengths keep only those still in range.
  const adjustLengths = () => {
    const { slotMinutes, minMinutes, maxMinutes, offeredMinutes } = getValues()
    const slot = Number(slotMinutes)
    const snap = (minutes: string) => String(Math.max(slot, Math.ceil(Number(minutes) / slot) * slot))
    const min = snap(minMinutes)
    const max = snap(maxMinutes)
    if (min !== minMinutes) setValue('minMinutes', min, { shouldDirty: true })
    if (max !== maxMinutes) setValue('maxMinutes', max, { shouldDirty: true })
    const allowed = lengthsBetween(slot, Number(min), Number(max))
    const kept = offeredMinutes.filter((length) => allowed.includes(length))
    if (kept.length !== offeredMinutes.length) setValue('offeredMinutes', kept, { shouldDirty: true })
    if (formState.isSubmitted) void trigger()
  }
  const onSubmit = handleSubmit((values) => {
    save.mutate(
      { activityId: selected.id, data: settingsBody(values) },
      {
        onSuccess: (saved) => {
          reset(toSettingsValues(saved))
          enqueueSnackbar(t('catalogue.saved', { name: saved.name }), { variant: 'success' })
        },
        onError: (error) => {
          const code = apiErrorCode(error)
          if (code === 'INVALID_BOOKING_LENGTHS') setError('offeredMinutes', { message: `errors.${code}` })
          if (code === 'PICK_MODE_DISABLED') setError('defaultPickMode', { message: `errors.${code}` })
          enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
        },
        onSettled: () => {
          refresh({ activityIds: [selected.id] })
        },
      },
    )
  })

  return (
    <>
      <CatalogueHeader
        summary={summary}
        onNew={() => {
          nameDialog.show(null)
        }}
        save={
          selected.bookable
            ? { disabled: !formState.isDirty, saving: save.isPending, onSave: () => void onSubmit() }
            : undefined
        }
      />
      <Split>
        <ActivityList
          activities={activities}
          archived={archived}
          resources={resources}
          selectedId={selected.id}
          onSelect={select}
        />
        <SectionColumn>
          <ActivityHeader
            activity={selected}
            onRename={() => {
              nameDialog.show(selected)
            }}
            onArchiveToggle={toggleArchive}
          />
          <BookableCard key={`bookable-${selected.id}`} activity={selected} />
          {selected.bookable && (
            <>
              <CourtsCard
                activity={selected}
                activities={everyActivity}
                resources={resources}
                onOpen={resourceDialog.show}
              />
              <GranularityCard control={control} onLengthsChange={adjustLengths} />
              <PickModeCard control={control} />
              <AddOnsCard activity={selected} onOpen={addOnDialog.show} />
              <PaymentCard key={selected.id} activity={selected} />
            </>
          )}
        </SectionColumn>
      </Split>
      <NewActivityDialog
        open={nameDialog.open}
        renaming={nameDialog.item ?? undefined}
        onClose={nameDialog.close}
        onCreated={(created) => {
          select(created.id)
        }}
      />
      <ResourceDialog
        open={resourceDialog.open}
        resource={resourceDialog.item}
        activity={selected}
        activities={everyActivity}
        resources={resources}
        onClose={resourceDialog.close}
      />
      <AddOnDialog open={addOnDialog.open} addOn={addOnDialog.item} activity={selected} onClose={addOnDialog.close} />
      <DiscardChangesDialog
        open={pending !== null}
        onKeep={() => {
          setPending(null)
        }}
        onDiscard={() => {
          pending?.()
          setPending(null)
        }}
      />
    </>
  )
}
