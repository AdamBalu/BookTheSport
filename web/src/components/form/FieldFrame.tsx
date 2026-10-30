import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ErrorText, Field, Label } from './FormTextField.styles'

import type { ReactNode } from 'react'

type FieldFrameProps = { label: string; error?: string; hint?: string; children: ReactNode }

// Mockup .field around a control that is not an input (a dropdown): the label above, the error (an i18n key) or
// the hint below.
export const FieldFrame = ({ label, error, hint, children }: FieldFrameProps) => {
  const { t } = useTranslation()
  return (
    <Field>
      <Label as="span">{label}</Label>
      {children}
      {error ? (
        <ErrorText role="alert">{t(error)}</ErrorText>
      ) : (
        hint && <Typography variant="caption">{hint}</Typography>
      )}
    </Field>
  )
}
