import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { usePlatformCentresInviteAdmin } from 'src/api/endpoints/platform/platform'
import { AppDialog } from 'src/components/AppDialog'
import { CaptionNote } from 'src/components/CaptionNote'
import { FormTextField } from 'src/components/form/FormTextField'
import { ShieldIcon } from 'src/components/icons/icons'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { errorMessageKey } from 'src/utils/apiError'

import { inviteAdminSchema, type InviteAdminValues } from './inviteAdmin.schema'
import { useCentresRefresh } from './useCentresRefresh'

import type { PlatformCentreDto } from 'src/api/model'

const EMPTY: InviteAdminValues = { email: '' }

type InviteAdminDialogProps = { centre: PlatformCentreDto | null; onClose: () => void }

// "Pozvat správce" from the row menu (design §9): one e-mail for a centre without an active administrator. The api
// resends to a pending administrator with that e-mail, else invites a new one.
export const InviteAdminDialog = ({ centre: subject, onClose }: InviteAdminDialogProps) => {
  const centre = useLastNonNull(subject)
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCentresRefresh()
  const invite = usePlatformCentresInviteAdmin()
  const { control, handleSubmit, reset } = useForm<InviteAdminValues>({
    resolver: zodResolver(inviteAdminSchema),
    defaultValues: EMPTY,
  })
  const close = () => {
    reset(EMPTY)
    onClose()
  }
  const onSubmit = handleSubmit(({ email }) => {
    if (!subject) return
    invite.mutate(
      { centreId: subject.id, data: { email } },
      {
        onSuccess: () => {
          enqueueSnackbar(t('platform.centres.toast.invited', { email }), { variant: 'success' })
          close()
        },
        onError: (error) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
        onSettled: () => void refresh(),
      },
    )
  })
  return (
    <AppDialog
      open={subject !== null}
      onClose={close}
      title={t('platform.invite.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('platform.invite.submit')}
      submitting={invite.isPending}
    >
      {centre && (
        <Typography variant="subtitle1" component="p">
          {t('platform.invite.centre', { name: centre.name })}
        </Typography>
      )}
      <FormTextField
        control={control}
        name="email"
        type="email"
        inputMode="email"
        label={t('platform.invite.email')}
        autoComplete="off"
        onSurface
      />
      <CaptionNote>
        <ShieldIcon />
        {t('platform.invite.note')}
      </CaptionNote>
    </AppDialog>
  )
}
