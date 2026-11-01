import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'

import { ColourField, type ColourKind } from './ColourField'
import { Announcements, Caption, ColourRow, Divider, GrowCaption } from './ColoursCard.styles'
import { StackCard } from './LookView.styles'
import { RejectedColour } from './RejectedColour'

import type { LookCheckDto } from 'src/api/model'

const KINDS = ['accent', 'secondary'] as const satisfies ColourKind[]

export type CheckState = 'done' | 'checking' | 'failed'

type ColoursCardProps = {
  valid: LookCheckDto
  latest: LookCheckDto
  draft: Record<ColourKind, string>
  state: CheckState
  onChange: (kind: ColourKind, value: string) => void
  onRetry: () => void
}

// Mockup "Barvy": the readable colours on top, a rejected attempt under a divider, and the check's own state.
export const ColoursCard = ({ valid, latest, draft, state, onChange, onRetry }: ColoursCardProps) => {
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
      <Announcements aria-live="polite">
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
        {state === 'checking' && <Caption>{t('look.colours.checking')}</Caption>}
        {state === 'failed' && (
          <ColourRow>
            <GrowCaption>{t('look.colours.checkFailed')}</GrowCaption>
            <Button variant="text" size="small" onClick={onRetry}>
              {t('look.colours.retry')}
            </Button>
          </ColourRow>
        )}
      </Announcements>
    </StackCard>
  )
}
