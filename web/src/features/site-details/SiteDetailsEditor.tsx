import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { IconButton, Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getSiteGetQueryKey, useSiteDetailsUpdate } from 'src/api/endpoints/site/site'
import { ADMIN_LOOK_ROUTE } from 'src/app/routes'
import { Button } from 'src/components/Button'
import { ChevronLeftIcon } from 'src/components/icons/icons'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { SectionColumn } from 'src/components/SectionColumn'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { AboutCard } from './AboutCard'
import { AddressCard } from './AddressCard'
import { ContactsCard } from './ContactsCard'
import { PhotosCard } from './PhotosCard'
import { type CentreText, detailsBody, toFormValues } from './siteDetails.format'
import { siteDetailsSchema, type SiteDetailsValues } from './siteDetails.schema'
import { DetailsGrid } from './SiteDetailsView.styles'
import { TextDialog } from './TextDialog'
import { TextsCard } from './TextsCard'
import { useDetailsWrites } from './useDetailsWrites'
import { useSiteRefresh } from './useSiteRefresh'

import type { SiteAdminDto } from 'src/api/model'

type TextState = { open: boolean; text: CentreText }

// The page's fields save together with "Uložit změny"; photos and each text save on their own.
export const SiteDetailsEditor = ({ site }: { site: SiteAdminDto }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const refresh = useSiteRefresh()
  const save = useSiteDetailsUpdate()
  const writes = useDetailsWrites(site.details)
  const [textDialog, setTextDialog] = useState<TextState>({ open: false, text: 'termsText' })
  const {
    control,
    handleSubmit,
    reset,
    setError,
    formState: { isDirty },
  } = useForm<SiteDetailsValues>({
    resolver: zodResolver(siteDetailsSchema),
    defaultValues: toFormValues(site.details),
  })

  const onError = (error: unknown) => {
    const code = apiErrorCode(error)
    if (code === 'INVALID_PHONE') setError('contactPhone', { message: 'errors.INVALID_PHONE' })
    if (code === 'MAP_LOCATION_INCOMPLETE') setError('latitude', { message: 'errors.MAP_LOCATION_INCOMPLETE' })
    enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
  }
  const onSubmit = handleSubmit((values) => {
    save.mutate(
      { data: detailsBody(values, writes.latest()) },
      {
        onSuccess: (updated) => {
          queryClient.setQueryData(getSiteGetQueryKey(), (current) => current && { ...current, details: updated })
          reset(toFormValues(updated))
          enqueueSnackbar(t('siteDetails.saved'), { variant: 'success' })
        },
        onError,
        onSettled: refresh,
      },
    )
  })

  return (
    <>
      <PageHeader>
        <IconButton component={Link} to={ADMIN_LOOK_ROUTE} aria-label={t('siteDetails.back')}>
          <ChevronLeftIcon />
        </IconButton>
        <TitleBlock>
          <Typography variant="h1">{t('siteDetails.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('siteDetails.subtitle')}
          </Typography>
        </TitleBlock>
        <Button
          size="small"
          disabled={!isDirty || writes.saving}
          loading={save.isPending}
          onClick={() => void onSubmit()}
        >
          {t('siteDetails.save')}
        </Button>
      </PageHeader>
      <DetailsGrid>
        <SectionColumn>
          <AboutCard control={control} />
          <AddressCard control={control} mapImage={site.details.mapImage} />
          <ContactsCard control={control} />
        </SectionColumn>
        <SectionColumn>
          <PhotosCard photos={site.photos} />
          <TextsCard
            details={site.details}
            disabled={writes.saving}
            onOpen={(text) => {
              setTextDialog({ open: true, text })
            }}
          />
        </SectionColumn>
      </DetailsGrid>
      <TextDialog
        text={textDialog.text}
        details={site.details}
        open={textDialog.open}
        onClose={() => {
          setTextDialog((current) => ({ ...current, open: false }))
        }}
      />
    </>
  )
}
