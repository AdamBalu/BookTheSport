import { useId, useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Button, Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getOpeningSchedulesGetAllQueryKey,
  useOpeningSchedulesDelete,
  useOpeningSchedulesGetAll,
  useOpeningSchedulesSave,
} from 'src/api/endpoints/opening-hours/opening-hours'
import { useCentre } from 'src/centre/useCentre'
import { DiscardChangesDialog } from 'src/components/DiscardChangesDialog'
import { AlertIcon } from 'src/components/icons/icons'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { StateView } from 'src/components/StateView'
import { errorMessageKey } from 'src/utils/apiError'
import { centreToday } from 'src/utils/localTime'

import { CENTRE_SCOPE, scopeOptions } from './openingHours.format'
import { HoursGrid } from './OpeningHoursView.styles'
import { scheduleBody, toScheduleValues, weekOf } from './schedule.format'
import { scheduleSchema, type ScheduleValues } from './schedule.schema'
import { ScopeSelect } from './ScopeSelect'
import { useHoursRefresh } from './useHoursRefresh'
import { WeeklyScheduleCard } from './WeeklyScheduleCard'
import { WeekSkeleton } from './WeekSkeleton'

import type { ReactNode } from 'react'
import type { AppSelectOption } from 'src/components/select/selectOption'

type ScheduleEditorProps = { resourceChoices: readonly AppSelectOption[]; aside: ReactNode }

// The page around its weekly schedule: "Uložit změny" saves the version on screen; switching the scope or the
// version with unsaved changes asks first (D6).
export const ScheduleEditor = ({ resourceChoices, aside }: ScheduleEditorProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refresh = useHoursRefresh()
  const formId = useId()
  const today = centreToday(useCentre().timezone)
  const [scope, setScope] = useState(CENTRE_SCOPE)
  const [versionId, setVersionId] = useState<string | null>(null)
  const [pendingSwitch, setPendingSwitch] = useState<(() => void) | null>(null)
  const resourceId = scope === CENTRE_SCOPE ? null : scope
  const params = resourceId === null ? undefined : { resourceId }
  const schedules = useOpeningSchedulesGetAll(params)
  const centreSchedules = useOpeningSchedulesGetAll(undefined, { query: { enabled: resourceId !== null } })
  const save = useOpeningSchedulesSave()
  const remove = useOpeningSchedulesDelete()

  const loaded = schedules.isSuccess && (resourceId === null || centreSchedules.isSuccess)
  const viewing = schedules.data?.upcoming.find((version) => version.id === versionId) ?? null
  const centreCurrent = centreSchedules.data?.current ?? null
  // The form follows what is on screen: another scope or version is another resourceId or validFrom, so it resets.
  const values = loaded
    ? toScheduleValues(resourceId, viewing ?? schedules.data.current, centreCurrent, viewing?.validFrom ?? today)
    : undefined
  const { control, handleSubmit, reset, formState } = useForm<ScheduleValues>({
    resolver: zodResolver(scheduleSchema),
    values,
  })

  const guard = (next: () => void) => {
    if (formState.isDirty) setPendingSwitch(() => next)
    else next()
  }
  const onError = (error: unknown) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
  const onSubmit = handleSubmit((form) => {
    save.mutate(
      { data: scheduleBody(form) },
      {
        onSuccess: (saved) => {
          queryClient.setQueryData(getOpeningSchedulesGetAllQueryKey(params), saved)
          // A version saved for a later day leaves today's in force, and the form returns to it.
          reset()
          setVersionId(null)
          enqueueSnackbar(t('openingHours.toast.saved'), { variant: 'success' })
        },
        onError,
        onSettled: refresh.schedules,
      },
    )
  })
  const deleteUpcoming = () => {
    if (!viewing) return
    remove.mutate(
      { scheduleId: viewing.id },
      {
        onSuccess: () => {
          setVersionId(null)
          enqueueSnackbar(t('openingHours.toast.upcomingDeleted'), { variant: 'success' })
        },
        onError,
        onSettled: refresh.schedules,
      },
    )
  }

  const failed = schedules.isError || centreSchedules.isError
  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('openingHours.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('openingHours.caption')}
          </Typography>
        </TitleBlock>
        <Button
          size="small"
          type="submit"
          form={formId}
          disabled={!loaded || !formState.isDirty}
          loading={save.isPending}
        >
          {t('openingHours.save')}
        </Button>
      </PageHeader>
      <ScopeSelect
        value={scope}
        options={scopeOptions(resourceChoices, t)}
        onChange={(next) => {
          if (next === scope) return
          guard(() => {
            setScope(next)
            setVersionId(null)
          })
        }}
      />
      <HoursGrid>
        {loaded && (
          <WeeklyScheduleCard
            formId={formId}
            control={control}
            onSubmit={(event) => void onSubmit(event)}
            resourceScope={resourceId !== null}
            centreWeek={weekOf(centreCurrent)}
            upcoming={viewing ? [] : schedules.data.upcoming}
            viewing={viewing}
            today={today}
            onShow={(next) => {
              guard(() => {
                setVersionId(next)
              })
            }}
            onDelete={deleteUpcoming}
            deleting={remove.isPending}
          />
        )}
        {!loaded && failed && (
          <StateView
            inline
            tone="warning"
            icon={<AlertIcon />}
            title={t('openingHours.week.loadError')}
            message={t('common.error.retryLater')}
            action={
              <Button
                onClick={() => {
                  void schedules.refetch()
                  if (resourceId !== null) void centreSchedules.refetch()
                }}
              >
                {t('common.action.reload')}
              </Button>
            }
          />
        )}
        {!loaded && !failed && <WeekSkeleton />}
        {aside}
      </HoursGrid>
      <DiscardChangesDialog
        open={pendingSwitch !== null}
        onKeep={() => {
          setPendingSwitch(null)
        }}
        onDiscard={() => {
          reset()
          pendingSwitch?.()
          setPendingSwitch(null)
        }}
      />
    </>
  )
}
