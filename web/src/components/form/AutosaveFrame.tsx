import { Typography } from '@mui/material'

import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'

import { Field, Label, LabelLine } from './FormTextField.styles'

import type { ReactNode, Ref } from 'react'
import type { FieldSaveState } from 'src/components/fieldSave/fieldSave'

type AutosaveFrameProps = {
  label: string
  // The input the label names; a control that names itself (a dropdown, a date) goes without.
  htmlFor?: string
  status: FieldSaveState
  onAction: () => void
  hint?: string
  frameRef?: Ref<HTMLDivElement>
  children: ReactNode
}

// Mockup .field with .py-lab around a control that saves on its own: its status at the end of the label's line.
export const AutosaveFrame = ({ label, htmlFor, status, onAction, hint, frameRef, children }: AutosaveFrameProps) => (
  <Field ref={frameRef}>
    <LabelLine>
      {htmlFor ? <Label htmlFor={htmlFor}>{label}</Label> : <Label as="span">{label}</Label>}
      <FieldSaveStatus place="title" status={status} onAction={onAction} />
    </LabelLine>
    {children}
    {hint && <Typography variant="caption">{hint}</Typography>}
  </Field>
)
