import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getSnapshotsGetAllQueryKey, useSnapshotsGetAll } from 'src/api/endpoints/platform/platform'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { ChoiceGroup } from 'src/components/form/ChoiceGroup'
import { AlertIcon, HistoryIcon } from 'src/components/icons/icons'
import { InfoNote } from 'src/components/InfoNote'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { errorMessageKey } from 'src/utils/apiError'

import { snapshotChoice } from './snapshot.format'
import { SnapshotsSkeleton } from './SnapshotsSkeleton'
import { useCentresRefresh } from './useCentresRefresh'
import { useRestoreRun } from './useRestoreRun'

import type { PlatformCentreDto } from 'src/api/model'

// Thirty days of retention keep a centre's backups well under the api's largest page.
const SNAPSHOTS_PAGE_SIZE = 100

type RestoreDialogProps = { centre: PlatformCentreDto | null; onClose: () => void }

// screen-platform-centres, third state: pick one of a suspended centre's ready backups and restore it. The api
// backs up the current state first; the centre stays suspended until the operator resumes it (design §6, §9).
export const RestoreDialog = ({ centre: subject, onClose }: RestoreDialogProps) => {
  const centre = useLastNonNull(subject)
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refresh = useCentresRefresh()
  const { restore, running } = useRestoreRun()
  const [chosen, setChosen] = useState<string | null>(null)
  const snapshots = useSnapshotsGetAll(
    centre?.id ?? '',
    { pageSize: SNAPSHOTS_PAGE_SIZE },
    { query: { enabled: centre !== null } },
  )
  const ready = (snapshots.data?.data ?? []).filter(({ status }) => status === 'ready')
  const selected = ready.find(({ id }) => id === chosen)?.id ?? ready[0]?.id ?? null

  const close = () => {
    setChosen(null)
    onClose()
  }

  const settle = (centreId: string) =>
    Promise.all([refresh(), queryClient.invalidateQueries({ queryKey: getSnapshotsGetAllQueryKey(centreId) })])

  const start = (current: PlatformCentreDto, snapshotId: string) => {
    restore(snapshotId).then(
      (job) => {
        if (job === null) return
        void settle(current.id)
        if (job.status === 'completed') {
          enqueueSnackbar(t('platform.restore.completed', { name: current.name }), { variant: 'success' })
          close()
        } else {
          const reason = t(`errors.${job.failureCode ?? 'INTERNAL'}`, { defaultValue: t('errors.INTERNAL') })
          enqueueSnackbar(t('platform.restore.failed', { reason }), { variant: 'error' })
        }
      },
      (error: unknown) => {
        void settle(current.id)
        enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
      },
    )
  }

  return (
    <AppDialog
      open={subject !== null}
      onClose={close}
      title={t('platform.restore.title', { name: centre?.name ?? '' })}
      onSubmit={(event) => {
        event.preventDefault()
        if (subject && selected) start(subject, selected)
      }}
      submitLabel={t('platform.restore.submit')}
      submittingLabel={t('platform.restore.submitting')}
      submitting={running}
      submitDisabled={selected === null}
      closeDisabled={running}
      width={mockupTokens.console.restoreDialogWidth}
    >
      <Typography variant="caption" component="p">
        {t('platform.restore.caption')}
      </Typography>
      <LoadSwap loading={snapshots.isPending} skeleton={<SnapshotsSkeleton />}>
        {snapshots.isError && (
          <InfoNote tone="warning">
            <AlertIcon />
            <Typography variant="caption" component="p">
              {t('platform.restore.loadError')} {t('common.error.retryLater')}
            </Typography>
          </InfoNote>
        )}
        {snapshots.isSuccess &&
          centre &&
          (ready.length === 0 ? (
            <InfoNote tone="muted">
              <HistoryIcon />
              <Typography variant="caption" component="p">
                {t('platform.restore.empty')}
              </Typography>
            </InfoNote>
          ) : (
            <ChoiceGroup
              name="snapshot"
              label={t('platform.restore.list')}
              srOnlyLabel
              stacked
              options={ready.map((snapshot) => snapshotChoice(snapshot, centre, i18n.language, t))}
              value={selected}
              onChange={setChosen}
            />
          ))}
      </LoadSwap>
      <InfoNote tone="warning">
        <AlertIcon />
        <Typography variant="caption" component="p">
          {t('platform.restore.warning')}
        </Typography>
      </InfoNote>
    </AppDialog>
  )
}
