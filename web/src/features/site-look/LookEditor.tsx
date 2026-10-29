import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Button, Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getSiteGetQueryKey, useSiteLookUpdate, useSiteLookUploadLogo } from 'src/api/endpoints/site/site'
import { basePalette } from 'src/app/basePalette'
import { ADMIN_LOOK_DETAILS_ROUTE } from 'src/app/routes'
import { CurrentCentreContext, useApplyCentreLook, useCentre } from 'src/centre/useCentre'
import { BuildingIcon, ChevronRightIcon } from 'src/components/icons/icons'
import { ListRowLink, ListSurface } from 'src/components/ListSurface.styles'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { errorMessageKey } from 'src/utils/apiError'

import { ColoursCard } from './ColoursCard'
import { Caption } from './ColoursCard.styles'
import { FontPairCard } from './FontPairCard'
import { LogoUploadCard } from './LogoUploadCard'
import { logoErrorKey } from './look.errors'
import { logoDocumentId } from './look.format'
import { lookSchema, type LookValues } from './look.schema'
import { LookPreview } from './LookPreview'
import { LookGrid, RowText, SettingsColumn } from './LookView.styles'
import { useLookCheck } from './useLookCheck'

import type { ColourKind } from './ColourField'
import type { SiteLookDto, UploadedImageDto } from 'src/api/model'

// The draft look: the preview follows every change, customers see it only after "Zveřejnit vzhled".
export const LookEditor = ({ look }: { look: SiteLookDto }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const centre = useCentre()
  const applyLook = useApplyCentreLook()
  const [uploaded, setUploaded] = useState<UploadedImageDto | null>(null)
  const {
    control,
    handleSubmit,
    setValue,
    formState: { isDirty },
  } = useForm<LookValues>({
    resolver: zodResolver(lookSchema),
    defaultValues: {
      accent: look.accent,
      secondary: look.secondary,
      fontPair: look.fontPair,
      logoDocumentId: logoDocumentId(look.logo),
    },
  })
  const [accent, secondary, fontPair] = useWatch({ control, name: ['accent', 'secondary', 'fontPair'] })
  const { latest, valid, check } = useLookCheck(look.check, centre.look?.palette ?? basePalette)
  const upload = useSiteLookUploadLogo()
  const publish = useSiteLookUpdate()

  const checking = latest.accent.value !== accent || latest.secondary.value !== secondary
  const readable = latest.accent.readable && latest.secondary.readable
  const canPublish = isDirty && !checking && readable && !upload.isPending && !publish.isPending

  const changeColour = (kind: ColourKind, value: string) => {
    setValue(kind, value, { shouldDirty: true })
    check({ accent, secondary, [kind]: value })
  }
  const uploadLogo = (file: File) => {
    upload.mutate(
      { data: { file } },
      {
        onSuccess: (image) => {
          setUploaded(image)
          setValue('logoDocumentId', image.documentId, { shouldDirty: true })
        },
        onError: (error) => enqueueSnackbar(t(logoErrorKey(error)), { variant: 'error' }),
      },
    )
  }
  const onSubmit = handleSubmit((values) => {
    publish.mutate(
      { data: values },
      {
        onSuccess: (published) => {
          if (published.check.palette) {
            applyLook({ fontPair: published.fontPair, logo: published.logo, palette: published.check.palette })
          }
          enqueueSnackbar(t('look.published'), { variant: 'success' })
          queryClient.setQueryData(getSiteGetQueryKey(), (site) => site && { ...site, look: published })
          void queryClient.invalidateQueries({ queryKey: getSiteGetQueryKey() })
        },
        onError: (error) => enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' }),
      },
    )
  })

  const draftCentre = { ...centre, look: { fontPair, logo: uploaded ?? look.logo, palette: valid.palette } }
  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('look.title')}</Typography>
          <Caption>{t('look.subtitle')}</Caption>
        </TitleBlock>
        <Button size="small" disabled={!canPublish} onClick={() => void onSubmit()}>
          {t('look.publish')}
        </Button>
      </PageHeader>
      <CurrentCentreContext value={draftCentre}>
        <LookGrid>
          <SettingsColumn>
            <LogoUploadCard uploading={upload.isPending} onFile={uploadLogo} />
            <ColoursCard valid={valid} latest={latest} draft={{ accent, secondary }} onChange={changeColour} />
            <FontPairCard
              value={fontPair}
              onChange={(pair) => {
                setValue('fontPair', pair, { shouldDirty: true })
              }}
            />
            <ListSurface>
              <ListRowLink to={ADMIN_LOOK_DETAILS_ROUTE}>
                <BuildingIcon />
                <RowText>
                  <Typography variant="subtitle1">{t('look.details.title')}</Typography>
                  <Caption>{t('look.details.caption')}</Caption>
                </RowText>
                <ChevronRightIcon />
              </ListRowLink>
            </ListSurface>
          </SettingsColumn>
          <LookPreview palette={valid.palette} fontPair={fontPair} />
        </LookGrid>
      </CurrentCentreContext>
    </>
  )
}
