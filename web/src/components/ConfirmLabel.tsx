import { ConfirmLabels } from './AppDialog.styles'
import { CheckIcon } from './icons/icons'

import type { ReactNode } from 'react'

type ConfirmLabelProps = { label: ReactNode; doneLabel: string; done: boolean }

// The confirm interaction's label (design language 5.2/2): the action's word, then a check and the done word in the
// same cell, so the button keeps the wider one's width from the start.
export const ConfirmLabel = ({ label, doneLabel, done }: ConfirmLabelProps) => (
  <ConfirmLabels>
    <span aria-hidden={done}>{label}</span>
    <span className="done" aria-hidden={!done}>
      <CheckIcon />
      {doneLabel}
    </span>
  </ConfirmLabels>
)
