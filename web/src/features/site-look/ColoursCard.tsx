import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ColourField, type ColourKind } from './ColourField'
import { Divider } from './ColoursCard.styles'
import { StackCard } from './LookView.styles'
import { RejectedColour } from './RejectedColour'

import type { LookCheckDto } from 'src/api/model'

const KINDS = ['accent', 'secondary'] as const satisfies ColourKind[]

type ColoursCardProps = {
  valid: LookCheckDto
  latest: LookCheckDto
  draft: Record<ColourKind, string>
  onChange: (kind: ColourKind, value: string) => void
}

// Mockup "Barvy": the readable colours on top, a rejected attempt under a divider.
export const ColoursCard = ({ valid, latest, draft, onChange }: ColoursCardProps) => {
  const { t } = useTranslation()
  const rejected = KINDS.filter((kind) => !latest[kind].readable)
  return (
    <StackCard>
      <Typography variant="h2">{t('look.colours.title')}</Typography>
      {KINDS.map((kind) => (
        <ColourField
          key={kind}
          kind={kind}
          check={valid[kind]}
          value={draft[kind]}
          onChange={(value) => {
            onChange(kind, value)
          }}
        />
      ))}
      {rejected.length > 0 && <Divider />}
      {rejected.map((kind) => (
        <RejectedColour
          key={kind}
          check={latest[kind]}
          onApply={(value) => {
            onChange(kind, value)
          }}
        />
      ))}
    </StackCard>
  )
}
