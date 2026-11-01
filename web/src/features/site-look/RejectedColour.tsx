import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { CloseIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'

import { Caption, ColourRow, GrowCaption, StaticSwatch, SuggestionSwatch } from './ColoursCard.styles'
import { formatRatio } from './look.format'
import { RowText } from './LookView.styles'

import type { ColourCheckDto } from 'src/api/model'

type RejectedColourProps = { check: ColourCheckDto; onApply: (value: string) => void }

// Mockup: the rejected attempt with both contrasts, then the nearest readable shade to take over.
export const RejectedColour = ({ check, onApply }: RejectedColourProps) => {
  const { t, i18n } = useTranslation()
  const ratio = (value: number) => formatRatio(value, i18n.language)
  return (
    <>
      <ColourRow>
        <StaticSwatch style={{ backgroundColor: check.value }} />
        <RowText>
          <Typography variant="subtitle1">{t('look.colours.attempt', { value: check.value })}</Typography>
          <Caption>
            {t('look.colours.attemptReason', {
              white: ratio(check.contrastWithWhite),
              ink: ratio(check.contrastWithInk),
            })}
          </Caption>
        </RowText>
        <StatusBadge tone="danger">
          <CloseIcon />
          {t('look.colours.unreadable')}
        </StatusBadge>
      </ColourRow>
      {check.suggestion && (
        <ColourRow>
          <SuggestionSwatch style={{ backgroundColor: check.suggestion.value }} />
          <GrowCaption>
            {t('look.colours.suggestion', {
              value: check.suggestion.value,
              ratio: ratio(check.suggestion.contrast),
            })}
          </GrowCaption>
          <Button
            variant="text"
            size="small"
            aria-label={t('look.colours.applyLabel', { value: check.suggestion.value })}
            onClick={() => {
              if (check.suggestion) onApply(check.suggestion.value)
            }}
          >
            {t('look.colours.apply')}
          </Button>
        </ColourRow>
      )}
    </>
  )
}
