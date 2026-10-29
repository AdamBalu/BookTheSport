import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getSiteGetQueryKey, useSiteDetailsUpdate } from 'src/api/endpoints/site/site'
import {
  siteDetailsUpdateBodyPrivacyTextMax,
  siteDetailsUpdateBodyRulesTextMax,
  siteDetailsUpdateBodyTermsTextMax,
} from 'src/api/zod/site/site.zod'
import { AppDialog } from 'src/components/AppDialog'
import { FormTextField } from 'src/components/form/FormTextField'
import { InfoIcon } from 'src/components/icons/icons'
import { InfoNote } from 'src/components/InfoNote'
import { errorMessageKey } from 'src/utils/apiError'

import { type CentreText, savedDetailsBody } from './siteDetails.format'
import { centreTextSchema, type CentreTextValues } from './siteDetails.schema'
import { useDetailsWrites } from './useDetailsWrites'
import { useSiteRefresh } from './useSiteRefresh'

import type { SiteDetailsDto } from 'src/api/model'

const TEXT_MAX: Record<CentreText, number> = {
  termsText: siteDetailsUpdateBodyTermsTextMax,
  rulesText: siteDetailsUpdateBodyRulesTextMax,
  privacyText: siteDetailsUpdateBodyPrivacyTextMax,
}

type TextDialogProps = { text: CentreText; details: SiteDetailsDto; open: boolean; onClose: () => void }

// screen-admin-centre-details, second state: one text in plain paragraphs; saving changed terms makes a new version.
export const TextDialog = ({ text, details, open, onClose }: TextDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refresh = useSiteRefresh()
  const save = useSiteDetailsUpdate()
  const writes = useDetailsWrites(details)
  const saved = details[text] ?? ''
  const { control, handleSubmit, reset } = useForm<CentreTextValues>({
    resolver: zodResolver(centreTextSchema(TEXT_MAX[text])),
    values: { text: saved },
  })

  const close = () => {
    reset({ text: saved })
    onClose()
  }
  const onSubmit = handleSubmit((values) => {
    const current = writes.latest()
    if (values.text.trim() === (current[text] ?? '').trim()) {
      close()
      return
    }
    const body = { ...savedDetailsBody(current), [text]: values.text.trim() === '' ? null : values.text }
    save.mutate(
      { data: body },
      {
        onSuccess: (updated) => {
          queryClient.setQueryData(getSiteGetQueryKey(), (site) => site && { ...site, details: updated })
          enqueueSnackbar(
            text === 'termsText' && updated.termsVersion !== current.termsVersion
              ? t('siteDetails.texts.savedVersion', { version: updated.termsVersion })
              : t('siteDetails.texts.saved'),
            { variant: 'success' },
          )
          onClose()
        },
        onError: (error) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
        onSettled: refresh,
      },
    )
  })

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t(`siteDetails.texts.${text}`)}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('siteDetails.texts.save')}
      submitting={save.isPending}
      submitDisabled={writes.saving}
      wide
    >
      <FormTextField
        control={control}
        name="text"
        label={t('siteDetails.texts.text')}
        multiline="tall"
        maxLength={TEXT_MAX[text]}
        onSurface
      />
      {text === 'termsText' && (
        <InfoNote tone="muted">
          <InfoIcon />
          <Typography variant="caption" component="p">
            {t('siteDetails.texts.versionNote', { version: details.termsVersion + 1 })}
          </Typography>
        </InfoNote>
      )}
    </AppDialog>
  )
}
