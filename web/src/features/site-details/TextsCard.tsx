import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { ChevronRightIcon } from 'src/components/icons/icons'
import { ListRowButton, ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'
import { formatCalendarDate } from 'src/utils/calendarDate'

import { CENTRE_TEXTS, type CentreText } from './siteDetails.format'
import { RowText } from './SiteDetailsView.styles'

import type { SiteDetailsDto } from 'src/api/model'

type TextsCardProps = { details: SiteDetailsDto; disabled: boolean; onOpen: (text: CentreText) => void }

// Mockup "Texty": terms with their version, the house rules and the privacy notice; each opens its text dialog.
export const TextsCard = ({ details, disabled, onOpen }: TextsCardProps) => {
  const { t, i18n } = useTranslation()
  const centre = useCentre()
  const caption = (text: CentreText) => {
    if (details[text] === null) return t('siteDetails.texts.empty')
    if (text !== 'termsText') return t('siteDetails.texts.filled')
    const version = details.termsVersion
    return details.termsUpdatedAt
      ? t('siteDetails.texts.versionEdited', {
          version,
          date: formatCalendarDate(details.termsUpdatedAt, centre.timezone, i18n.language),
        })
      : t('siteDetails.texts.version', { version })
  }
  return (
    <SectionCard title={t('siteDetails.texts.title')}>
      <ListSurface>
        {CENTRE_TEXTS.map((text) => (
          <ListRowButton
            key={text}
            disabled={disabled}
            onClick={() => {
              onOpen(text)
            }}
          >
            <RowText>
              <Typography variant="subtitle1">{t(`siteDetails.texts.${text}`)}</Typography>
              <Typography variant="caption" component="p">
                {caption(text)}
              </Typography>
            </RowText>
            <ChevronRightIcon />
          </ListRowButton>
        ))}
      </ListSurface>
    </SectionCard>
  )
}
