import { useState } from 'react'
import { Typography } from '@mui/material'

import { CheckIcon } from 'src/components/icons/icons'

import { FlatRow, TightStack, UndoButton } from './CheckInPanel.styles'
import { UndoCheckInDialog } from './UndoCheckInDialog'
import { useCheckInCopy } from './useCheckInCopy'

import type { CheckInViewDto } from 'src/api/model'

type CheckedInLineProps = {
  view: CheckInViewDto
  subject: string
  // A code scanned again: "Už odbaveno" (G-K8).
  again: boolean
  onUndone: (view: CheckInViewDto) => void
  onChanged: () => void
}

// G-K7: when and by whom, "Vrátit check-in" on the booking's day; the next day why it is no longer offered.
export const CheckedInLine = ({ view, subject, again, onUndone, onChanged }: CheckedInLineProps) => {
  const copy = useCheckInCopy()
  const { t } = copy
  const [undoing, setUndoing] = useState(false)
  const line = view.checkedIn && copy.checkedInLine(view.checkedIn, view.serverNow)
  return (
    <TightStack>
      <FlatRow>
        <CheckIcon />
        <Typography variant="subtitle1" className="grow tnum">
          {line ? t(again ? 'checkIn.line.already' : 'checkIn.line.checked', line) : t('checkIn.panel.done')}
        </Typography>
      </FlatRow>
      {view.undo.allowed ? (
        <UndoButton
          variant="text"
          size="small"
          onClick={() => {
            setUndoing(true)
          }}
        >
          {t('checkIn.undo.action')}
        </UndoButton>
      ) : (
        view.undo.reason === 'day_over' && (
          <Typography variant="caption" component="p">
            {t('checkIn.undo.dayOver')}
          </Typography>
        )
      )}
      <UndoCheckInDialog
        open={undoing}
        bookingId={view.bookingId}
        expectedVersion={view.version}
        subject={subject}
        onUndone={onUndone}
        onChanged={onChanged}
        onClose={() => {
          setUndoing(false)
        }}
      />
    </TightStack>
  )
}
