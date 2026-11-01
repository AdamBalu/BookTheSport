import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { StudentIcon } from 'src/components/icons/icons'

import { FlatSecondaryButton, FlatStack, RowActions, RowHead, WarningRow } from './CheckInPanel.styles'

import type { ReasonAction, ReasonRowView } from './reasonRows'

type ReasonRowProps = { row: ReasonRowView; onAction: (action: ReasonAction) => void }

// One thing the desk should look at (G-K5, G-K6): money on the warning tint, a document on the canvas with its actions.
export const ReasonRow = ({ row, onAction }: ReasonRowProps) => {
  const { t } = useTranslation()
  const Icon = row.icon
  if (row.tone === 'warning')
    return (
      <WarningRow>
        <Icon />
        <Typography variant="subtitle1" className="grow tnum">
          {row.title}
        </Typography>
        {row.actions.includes('pay') && (
          <FlatSecondaryButton
            size="small"
            onClick={() => {
              onAction('pay')
            }}
          >
            {t('checkIn.reason.pay')}
          </FlatSecondaryButton>
        )}
      </WarningRow>
    )
  return (
    <FlatStack>
      <RowHead>
        <Icon />
        <div className="grow">
          <Typography variant="subtitle1" className="tnum">
            {row.title}
          </Typography>
          {row.caption && (
            <Typography variant="caption" component="p">
              {row.caption}
            </Typography>
          )}
        </div>
      </RowHead>
      <RowActions>
        {row.actions.includes('verify') && (
          <FlatSecondaryButton
            size="small"
            startIcon={<StudentIcon />}
            onClick={() => {
              onAction('verify')
            }}
          >
            {row.verifyLabel}
          </FlatSecondaryButton>
        )}
        {row.actions.includes('revoke') && (
          <Button
            variant="text"
            size="small"
            onClick={() => {
              onAction('revoke')
            }}
          >
            {t('checkIn.revoke.action')}
          </Button>
        )}
      </RowActions>
    </FlatStack>
  )
}
