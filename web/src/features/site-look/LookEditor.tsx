import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getSiteGetQueryKey, useSiteLookUpdate, useSiteLookUploadLogo } from 'src/api/endpoints/site/site'
import { basePalette } from 'src/app/basePalette'
import { ADMIN_LOOK_DETAILS_ROUTE } from 'src/app/routes'
import { CurrentCentreContext, useApplyCentreLook, useCentre } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { BuildingIcon, ChevronRightIcon } from 'src/components/icons/icons'
import { ListRowLink, ListSurface } from 'src/components/ListSurface.styles'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { errorMessageKey } from 'src/utils/apiError'

import { type CheckState, ColoursCard } from './ColoursCard'
import { Caption } from './ColoursCard.styles'
import { FontPairCard } from './FontPairCard'
import { LogoUploadCard } from './LogoUploadCard'
import { logoErrorKey, logoFileProblemKey } from './look.errors'
import { currentLogoId, sameColours } from './look.format'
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
  const logoId = currentLogoId(look)
  const {
    control,
    handleSubmit,
    setValue,
    formState: { isDirty },
  } = useForm<LookValues>({
    resolver: zodResolver(lookSchema),
    defaultValues: {
      accent: look.check.accent.value,
      secondary: look.check.secondary.value,
      fontPair: look.fontPair,
      logoDocumentId: logoId ?? null,
    },
  })
  const [accent, secondary, fontPair] = useWatch({ control, name: ['accent', 'secondary', 'fontPair'] })
  const { latest, valid, failed, check, retry } = useLookCheck(look.check, centre.look?.palette ?? basePalette)
  const upload = useSiteLookUploadLogo()
  const publish = useSiteLookUpdate()

  const draft = { accent, secondary }
  const checkState: CheckState =
    failed && sameColours(failed, draft)
      ? 'failed'
      : sameColours({ accent: latest.accent.value, secondary: latest.secondary.value }, draft)
        ? 'done'
        : 'checking'
  const readable = latest.accent.readable && latest.secondary.readable
  // Without the current logo's id a publish could drop the logo, so it waits for a new upload (fail closed).
  const logoUnknown = logoId === undefined && uploaded === null
  const canPublish = isDirty && checkState === 'done' && readable && !logoUnknown && !upload.isPending

  const changeColour = (kind: ColourKind, value: string) => {
    setValue(kind, value, { shouldDirty: true })
    check({ accent, secondary, [kind]: value })
  }
  const uploadLogo = (file: File) => {
    const problem = logoFileProblemKey(file)
    if (problem) {
      enqueueSnackbar(t(problem), { variant: 'error' })
      return
    }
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
        <Button size="small" loading={publish.isPending} disabled={!canPublish} onClick={() => void onSubmit()}>
          {t('look.publish')}
        </Button>
      </PageHeader>
      <CurrentCentreContext value={draftCentre}>
        <LookGrid>
          <SettingsColumn>
            <LogoUploadCard uploading={upload.isPending} currentUnknown={logoUnknown} onFile={uploadLogo} />
            <ColoursCard
              valid={valid}
              latest={latest}
              draft={draft}
              state={checkState}
              onChange={changeColour}
              onRetry={retry}
            />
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
