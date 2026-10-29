import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { paragraphs } from 'src/utils/paragraphs'

import { TextCard } from './CentreText.styles'
import { InfoIcon } from './icons/icons'
import { InfoNote } from './InfoNote'

// A centre's own text as plain paragraphs, never markup (XC-19); no text yet shows the note (screen-public-text).
export const CentreText = ({ text, className }: { text: string | null; className?: string }) => {
  const { t } = useTranslation()
  if (text === null) {
    return (
      <InfoNote tone="muted" className={className}>
        <InfoIcon />
        <Typography variant="caption" component="p">
          {t('centreText.empty')}
        </Typography>
      </InfoNote>
    )
  }
  return (
    <TextCard className={className}>
      {paragraphs(text).map((paragraph, index) => (
        <Typography key={index}>{paragraph}</Typography>
      ))}
    </TextCard>
  )
}
