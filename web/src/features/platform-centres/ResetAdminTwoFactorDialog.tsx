import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { usePlatformCentresResetAdminTwoFactor } from 'src/api/endpoints/platform/platform'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { CaptionError } from 'src/components/CaptionError'
import { CaptionNote } from 'src/components/CaptionNote'
import { FlatRow } from 'src/components/check-in/CheckInPanel.styles'
import { FormTextField } from 'src/components/form/FormTextField'
import { Field } from 'src/components/form/FormTextField.styles'
import { AlertIcon, BuildingIcon, ShieldIcon } from 'src/components/icons/icons'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { apiErrorCode } from 'src/utils/apiError'
import { resetTwoFactorErrorKey } from 'src/utils/resetTwoFactorError'

import { resetAdminTwoFactorSchema, type ResetAdminTwoFactorValues } from './resetAdminTwoFactor.schema'

import type { PlatformCentreDto } from 'src/api/model'

const EMPTY: ResetAdminTwoFactorValues = { email: '' }

type ResetAdminTwoFactorDialogProps = { centre: PlatformCentreDto | null; onClose: () => void }

// The reset for a sole administrator who lost the phone (G-A2): the operator types the e-mail after verifying the
// person outside the system. A 404 means no active administrator of this centre has that e-mail.
export const ResetAdminTwoFactorDialog = ({ centre: subject, onClose }: ResetAdminTwoFactorDialogProps) => {
  const centre = useLastNonNull(subject)
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const resetAdmin = usePlatformCentresResetAdminTwoFactor()
  const beat = useConfirmBeat()
  const { control, handleSubmit, reset } = useForm<ResetAdminTwoFactorValues>({
    resolver: zodResolver(resetAdminTwoFactorSchema),
    defaultValues: EMPTY,
  })
  const unknownEmail = apiErrorCode(resetAdmin.error) === 'NOT_FOUND'
  const close = () => {
    resetAdmin.reset()
    reset(EMPTY)
    onClose()
  }
  const onSubmit = handleSubmit(({ email }) => {
    if (!subject || beat.done) return
    resetAdmin.mutate(
      { centreId: subject.id, data: { email } },
      {
        onSuccess: () => {
          beat.play(() => {
            close()
            enqueueSnackbar(t('staff.resetTwoFactor.sent', { email }), { variant: 'success' })
          })
        },
      },
    )
  })
  return (
    <AppDialog
      open={subject !== null}
      onClose={close}
      title={t('platform.resetAdmin.title')}
      width={mockupTokens.console.resetDialogWidth}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('staff.resetTwoFactor.submit')}
      submittingLabel={t('staff.resetTwoFactor.submit')}
      submitting={resetAdmin.isPending}
      closeDisabled={resetAdmin.isPending || beat.done}
      doneLabel={t('staff.resetTwoFactor.done')}
      done={beat.done}
    >
      {centre && (
        <FlatRow>
          <BuildingIcon />
          <Typography variant="subtitle1" className="grow">
            {centre.name}
          </Typography>
        </FlatRow>
      )}
      <Typography component="p">{t('staff.resetTwoFactor.body')}</Typography>
      <Field>
        <FormTextField
          control={control}
          name="email"
          type="email"
          inputMode="email"
          label={t('platform.resetAdmin.email')}
          autoComplete="off"
          onSurface
          invalid={unknownEmail}
          onChange={() => {
            if (unknownEmail) resetAdmin.reset()
          }}
        />
        {unknownEmail && (
          <CaptionError role="alert">
            <AlertIcon />
            {t('platform.resetAdmin.unknownEmail')}
          </CaptionError>
        )}
      </Field>
      <CaptionNote>
        <ShieldIcon />
        {t('platform.resetAdmin.note')}
      </CaptionNote>
      {resetAdmin.isError && !unknownEmail && (
        <CaptionError role="alert">
          <AlertIcon />
          {t(resetTwoFactorErrorKey(resetAdmin.error))}
        </CaptionError>
      )}
    </AppDialog>
  )
}
