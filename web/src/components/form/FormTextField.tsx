import { useId } from 'react'
import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ErrorText, Field, Input, Label } from './FormTextField.styles'

import type { HTMLInputTypeAttribute } from 'react'

type FormTextFieldProps<T extends FieldValues> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  hint?: string
  type?: HTMLInputTypeAttribute
  autoComplete?: string
  inputMode?: 'text' | 'tel' | 'email' | 'numeric'
  onSurface?: boolean
}

// The one react-hook-form binding for text inputs: label above, error (an i18n key) or hint below.
export const FormTextField = <T extends FieldValues>({
  control,
  name,
  label,
  hint,
  type = 'text',
  autoComplete,
  inputMode,
  onSurface = false,
}: FormTextFieldProps<T>) => {
  const { t } = useTranslation()
  const id = useId()
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => {
        const error = fieldState.error?.message
        const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined
        return (
          <Field>
            <Label htmlFor={id}>{label}</Label>
            <Input
              {...field}
              value={field.value ?? ''}
              id={id}
              type={type}
              autoComplete={autoComplete}
              onSurface={onSurface}
              error={error !== undefined}
              inputProps={{ inputMode, 'aria-describedby': describedBy, 'aria-invalid': error !== undefined }}
            />
            {error ? (
              <ErrorText id={`${id}-error`}>{t(error)}</ErrorText>
            ) : (
              hint && (
                <Typography id={`${id}-hint`} variant="caption">
                  {hint}
                </Typography>
              )
            )}
          </Field>
        )
      }}
    />
  )
}
