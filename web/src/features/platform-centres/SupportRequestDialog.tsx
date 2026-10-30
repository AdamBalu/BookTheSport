import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getSupportRequestsGetMineQueryKey, useSupportRequestsCreate } from 'src/api/endpoints/platform/platform'
import { supportRequestsCreateBodyReasonMax } from 'src/api/zod/platform/platform.zod'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { CaptionNote } from 'src/components/CaptionNote'
import { FormTextField } from 'src/components/form/FormTextField'
import { BuildingIcon, InfoIcon } from 'src/components/icons/icons'
import { InfoNote } from 'src/components/InfoNote'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { errorMessageKey } from 'src/utils/apiError'

import { TwoLines } from './CentresView.styles'
import { supportRequestSchema, type SupportRequestValues } from './supportRequest.schema'

import type { PlatformCentreDto } from 'src/api/model'

const EMPTY: SupportRequestValues = { reason: '' }

type SupportRequestDialogProps = { centre: PlatformCentreDto | null; onClose: () => void }

// "Požádat o přístup k zákazníkům" from a centre's ⋯ (XC-20, G-S2): the reason the centre admin reads; "Odeslat
// žádost" confirms in place, then the request waits in Moje žádosti.
export const SupportRequestDialog = ({ centre: subject, onClose }: SupportRequestDialogProps) => {
  const centre = useLastNonNull(subject)
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const request = useSupportRequestsCreate()
  const beat = useConfirmBeat()
  const { control, handleSubmit, reset } = useForm<SupportRequestValues>({
    resolver: zodResolver(supportRequestSchema),
    defaultValues: EMPTY,
  })
  const close = () => {
    reset(EMPTY)
    onClose()
  }
  const onSubmit = handleSubmit(({ reason }) => {
    if (!subject) return
    request.mutate(
      { centreId: subject.id, data: { reason: reason.trim() } },
      {
        onSuccess: () => {
          beat.play(() => {
            close()
            enqueueSnackbar(t('platform.supportRequest.sent', { name: subject.name }), { variant: 'success' })
          })
        },
        onError: (error) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
        onSettled: () => void queryClient.invalidateQueries({ queryKey: getSupportRequestsGetMineQueryKey() }),
      },
    )
  })
  return (
    <AppDialog
      open={subject !== null}
      onClose={close}
      title={t('platform.supportRequest.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('platform.supportRequest.submit')}
      submitting={request.isPending}
      doneLabel={t('platform.supportRequest.done')}
      done={beat.done}
      closeDisabled={request.isPending || beat.done}
      width={mockupTokens.console.requestDialogWidth}
    >
      {centre && (
        <InfoNote tone="muted">
          <BuildingIcon />
          <TwoLines>
            <Typography variant="subtitle1" component="p">
              {centre.name}
            </Typography>
            <Typography variant="caption" component="p">
              {centre.webHost}
            </Typography>
          </TwoLines>
        </InfoNote>
      )}
      <FormTextField
        control={control}
        name="reason"
        label={t('platform.supportRequest.reason')}
        multiline="short"
        maxLength={supportRequestsCreateBodyReasonMax}
        onSurface
      />
      <CaptionNote>
        <InfoIcon />
        <span>{t('platform.supportRequest.note')}</span>
      </CaptionNote>
    </AppDialog>
  )
}
