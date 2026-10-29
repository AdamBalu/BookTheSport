import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { CheckIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'

import { Caption, ColourRow, Swatch } from './ColoursCard.styles'
import { formatRatio, textContrast, textOnColourIsWhite } from './look.format'
import { RowText } from './LookView.styles'

import type { ColourCheckDto } from 'src/api/model'

export type ColourKind = 'accent' | 'secondary'

type ColourFieldProps = { kind: ColourKind; check: ColourCheckDto; value: string; onChange: (value: string) => void }

// One brand colour: the last readable value with its verdict; the swatch opens the native picker on the draft.
export const ColourField = ({ kind, check, value, onChange }: ColourFieldProps) => {
  const { t, i18n } = useTranslation()
  const captionId = useId()
  const verdictId = useId()
  const label = t(`look.colours.${kind}`)
  const caption =
    kind === 'accent'
      ? t('look.colours.accentCaption', { value: check.value, dark: check.darkValue ?? check.value })
      : t(textOnColourIsWhite(check) ? 'look.colours.secondaryOnWhite' : 'look.colours.secondaryOnInk', {
          value: check.value,
        })
  return (
    <ColourRow>
      <Swatch style={{ backgroundColor: check.value }}>
        <input
          type="color"
          aria-label={label}
          aria-describedby={`${captionId} ${verdictId}`}
          value={value.toLowerCase()}
          onChange={(event) => {
            onChange(event.target.value.toUpperCase())
          }}
        />
      </Swatch>
      <RowText>
        <Typography variant="subtitle1">{label}</Typography>
        <Caption id={captionId}>{caption}</Caption>
      </RowText>
      <StatusBadge tone="done" id={verdictId} role="status">
        <CheckIcon />
        {t('look.colours.readable', { ratio: formatRatio(textContrast(check), i18n.language) })}
      </StatusBadge>
    </ColourRow>
  )
}
