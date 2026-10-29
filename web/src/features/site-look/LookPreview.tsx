import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { MoonIcon, SunIcon } from 'src/components/icons/icons'

import { Caption } from './ColoursCard.styles'
import { CardHeading, PhoneColumn, Phones, SchemeLabel } from './LookPreview.styles'
import { StackCard } from './LookView.styles'
import { PreviewPhone } from './PreviewPhone'
import { previewTheme } from './previewScheme'

import type { FontPair, SchemePalettesDto } from 'src/api/model'

type LookPreviewProps = { palette: SchemePalettesDto; fontPair: FontPair }

// Mockup "Živý náhled": the customer's booking card in both schemes, from the last readable palette.
export const LookPreview = ({ palette, fontPair }: LookPreviewProps) => {
  const { t } = useTranslation()
  const themes = useMemo(
    () => ({ light: previewTheme('light', palette, fontPair), dark: previewTheme('dark', palette, fontPair) }),
    [palette, fontPair],
  )
  return (
    <StackCard>
      <CardHeading>
        <Typography variant="h2">{t('look.preview.title')}</Typography>
        <Caption>{t('look.preview.subtitle')}</Caption>
      </CardHeading>
      <Phones>
        <PhoneColumn>
          <SchemeLabel>
            <SunIcon />
            {t('look.preview.light')}
          </SchemeLabel>
          <PreviewPhone scheme="light" theme={themes.light} />
        </PhoneColumn>
        <PhoneColumn>
          <SchemeLabel>
            <MoonIcon />
            {t('look.preview.dark')}
          </SchemeLabel>
          <PreviewPhone scheme="dark" theme={themes.dark} />
        </PhoneColumn>
      </Phones>
      <Caption>{t('look.preview.note')}</Caption>
    </StackCard>
  )
}
