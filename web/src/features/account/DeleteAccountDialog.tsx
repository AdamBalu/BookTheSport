import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { getMeErasurePreviewQueryKey, useMeErasurePreview } from 'src/api/endpoints/customer-data/customer-data'
import { AppDialog } from 'src/components/AppDialog'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { CaptionError } from 'src/components/CaptionError'
import { CaptionNote } from 'src/components/CaptionNote'
import { AlertIcon, LockIcon } from 'src/components/icons/icons'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'

import { CentreBlockers, CentreList } from './DeleteAccountBlockers'
import { LoadFailed, LoadingLines } from './DeleteAccountDialog.styles'
import { useDeleteAccount } from './useDeleteAccount'

import type { DeleteScope } from './deleteAccount'
import type { ErasurePreviewDto } from 'src/api/model'

type DeleteAccountDialogProps = { scope: DeleteScope; opening: number; open: boolean; onClose: () => void }

const LOGIN_KEY = {
  removed: 'account.data.login.removed',
  kept_other_profiles: 'account.data.login.keptOtherProfiles',
  kept_staff: 'account.data.login.keptStaff',
  kept_platform_admin: 'account.data.login.keptPlatformAdmin',
} as const

const FAILURE_KEY = {
  nothingChanged: 'account.data.failed.nothingChanged',
  unknown: 'account.data.failed.unknown',
  blocked: 'account.data.failed.blocked',
} as const

const TITLE_KEY = { centre: 'account.data.title.centre', everywhere: 'account.data.title.everywhere' } as const
const CONSEQUENCE_KEY = {
  centre: 'account.data.consequence.centre',
  everywhere: 'account.data.consequence.everywhere',
} as const
const SKELETON_LINES = ['100%', '94%', '100%', '62%']
const SKELETON_LOGIN_LINE = '74%'

const centresIn = (preview: ErasurePreviewDto, scope: DeleteScope) =>
  scope === 'centre' ? preview.centres.filter((centre) => centre.current) : preview.centres

const PreviewSkeleton = () => (
  <>
    <LoadingLines aria-busy>
      {SKELETON_LINES.map((width, line) => (
        <Skeleton key={line} variant="text" width={width} />
      ))}
    </LoadingLines>
    <LoadingLines aria-busy>
      <Skeleton variant="text" width={SKELETON_LOGIN_LINE} />
    </LoadingLines>
  </>
)

type PreviewBodyProps = { preview: ErasurePreviewDto; scope: DeleteScope; blocked: boolean }

// G-D1: what goes and what stays, what holds it back, and the login's fate. Every figure is the preview's.
const PreviewBody = ({ preview, scope, blocked }: PreviewBodyProps) => {
  const { t } = useTranslation()
  const centres = centresIn(preview, scope)
  const login = scope === 'centre' ? preview.loginAfterThisCentre : preview.loginAfterEverywhere
  return (
    <>
      <Typography component="p">{t(CONSEQUENCE_KEY[scope])}</Typography>
      {scope === 'centre' ? (
        centres.map((centre) => <CentreBlockers key={centre.centreName} centre={centre} />)
      ) : (
        <>
          <CentreList centres={centres} />
          {blocked && (
            <Typography variant="caption" component="p">
              {t('account.data.blockedEverywhere')}
            </Typography>
          )}
        </>
      )}
      <Typography variant="subtitle1" component="p">
        {t(LOGIN_KEY[login])}
      </Typography>
      {scope === 'everywhere' && centres.length > 1 && !blocked && (
        <Typography variant="caption" component="p">
          {t('account.data.copyPerCentre')}
        </Typography>
      )}
    </>
  )
}

// "Smazat účet v tomto centru" / "Smazat všude": a bottom sheet on the phone, a dialog from `sm`. A sign-in older than
// the api's limit first asks to sign in again and reopens here; the blockers leave "Smazat" disabled.
export const DeleteAccountDialog = ({ scope, opening, open, onClose }: DeleteAccountDialogProps) => {
  const { t } = useTranslation()
  // One read per opening: what an earlier opening showed may no longer be true.
  const preview = useMeErasurePreview({
    query: { queryKey: [...getMeErasurePreviewQueryKey(), opening], enabled: open, gcTime: 0, staleTime: 0 },
  })
  const remove = useDeleteAccount(scope, () => void preview.refetch())
  const { showLoader, showContent } = useLoaderVisibility(preview.isPending)
  const data = showContent ? preview.data : undefined
  const blocked = data ? centresIn(data, scope).some((centre) => centre.blockers.length > 0) : false
  const reauth = !blocked && (data?.reauthRequired === true || remove.reauthRequired)
  // A stale preview said nothing blocks; once the fresh one shows the blocker, that says it better than this line.
  const failure = remove.failure === 'blocked' && (blocked || preview.isFetching) ? null : remove.failure

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t(TITLE_KEY[scope])}
      onSubmit={(event) => {
        event.preventDefault()
        if (reauth) remove.signInAgain()
        else remove.submit()
      }}
      submitLabel={reauth ? t('account.data.reauth.action') : t('account.data.delete')}
      submitting={remove.pending}
      submittingLabel={t('account.data.deleting')}
      submitDisabled={!data || blocked || preview.isFetching}
      closeDisabled={remove.pending || remove.done}
      doneLabel={reauth ? undefined : t('account.data.deleted')}
      done={remove.done}
      danger={!reauth}
      sheetOnPhone
    >
      {preview.isError && !preview.data && (
        <LoadFailed>
          <AlertIcon />
          <Typography variant="subtitle1" component="p">
            {t('account.data.loadFailed')}
          </Typography>
          <SecondaryButton loading={preview.isFetching} size="small" onClick={() => void preview.refetch()}>
            {t('account.data.retry')}
          </SecondaryButton>
        </LoadFailed>
      )}
      {showLoader && <PreviewSkeleton />}
      {data && <PreviewBody preview={data} scope={scope} blocked={blocked} />}
      {data && reauth && (
        <CaptionNote>
          <LockIcon />
          {t('account.data.reauth.caption')}
        </CaptionNote>
      )}
      {failure && (
        <CaptionError role="alert">
          <AlertIcon />
          {t(FAILURE_KEY[failure])}
        </CaptionError>
      )}
    </AppDialog>
  )
}
