import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'

import { useMeUpdateProfile } from 'src/api/endpoints/me/me'
import { AppDialog } from 'src/components/AppDialog'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { apiErrorCode } from 'src/utils/apiError'

import { phoneOrNull, profileEditSchema, type ProfileEditValues } from './account.schema'
import { useMeRefresh } from './useMeRefresh'

import type { MyProfileDto } from 'src/api/model'

type ProfileEditDialogProps = { profile: MyProfileDto; open: boolean; onClose: () => void }

// Name and phone at this centre; the e-mail belongs to the sign-in and is not edited here.
export const ProfileEditDialog = ({ profile, open, onClose }: ProfileEditDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useMeRefresh()
  const defaults = { firstName: profile.firstName, lastName: profile.lastName, phone: profile.phone ?? '' }
  const { control, handleSubmit, reset, setError } = useForm<ProfileEditValues>({
    resolver: zodResolver(profileEditSchema),
    values: defaults,
  })
  const updateProfile = useMeUpdateProfile()

  const close = () => {
    reset(defaults)
    onClose()
  }

  const onSubmit = handleSubmit((values) => {
    updateProfile.mutate(
      { data: { ...values, phone: phoneOrNull(values.phone) } },
      {
        onSuccess: () => {
          refresh.onSuccess()
          enqueueSnackbar(t('account.edit.saved'), { variant: 'success' })
          onClose()
        },
        onError: (error) => {
          if (apiErrorCode(error) === 'INVALID_PHONE') {
            setError('phone', { message: 'errors.INVALID_PHONE' }, { shouldFocus: true })
          } else {
            refresh.onError(error)
          }
        },
      },
    )
  })

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t('account.edit.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('common.action.save')}
      submitting={updateProfile.isPending}
    >
      <Grid2>
        <FormTextField control={control} name="firstName" label={t('account.field.firstName')} onSurface />
        <FormTextField control={control} name="lastName" label={t('account.field.lastName')} onSurface />
      </Grid2>
      <FormTextField
        control={control}
        name="phone"
        type="tel"
        inputMode="tel"
        label={t('account.field.phone')}
        onSurface
      />
    </AppDialog>
  )
}
