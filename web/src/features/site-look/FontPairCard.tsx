import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { FontPair } from 'src/api/model'
import { FONT_PAIRS } from 'src/app/fontPairs'
import { AppSelect } from 'src/components/select/AppSelect'

import { Caption } from './ColoursCard.styles'
import { StackCard } from './LookView.styles'

type FontPairCardProps = { value: FontPair; onChange: (value: FontPair) => void }

// Mockup "Písmo": the curated pairs as a dropdown (owner preference), each with its character.
export const FontPairCard = ({ value, onChange }: FontPairCardProps) => {
  const { t } = useTranslation()
  const options = Object.values(FontPair).map((pair) => ({
    value: pair,
    label: t(FONT_PAIRS[pair].labelKey),
    caption: t(FONT_PAIRS[pair].captionKey),
  }))
  return (
    <StackCard>
      <Typography variant="h2">{t('look.fonts.title')}</Typography>
      <AppSelect
        label={t('look.fonts.label')}
        sheetTitle={t('look.fonts.title')}
        field
        value={value}
        options={options}
        onChange={onChange}
      />
      <Caption>{t('look.fonts.note')}</Caption>
    </StackCard>
  )
}
