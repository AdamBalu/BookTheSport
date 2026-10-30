import { useId } from 'react'
import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Count, ErrorText, Field, Footer, Input, Label } from './FormTextField.styles'

import type { HTMLInputTypeAttribute, ReactNode } from 'react'

// A long text grows with its content up to this many rows, then scrolls inside the field.
const TALL_MAX_ROWS = 16

type FormTextFieldProps<T extends FieldValues> = {
  control: Control<T>
  name: FieldPath<T>
  label: string
  hiddenLabel?: boolean
  hint?: string
  type?: HTMLInputTypeAttribute
  autoComplete?: string
  inputMode?: 'text' | 'tel' | 'email' | 'numeric' | 'decimal'
  onSurface?: boolean
  multiline?: 'short' | 'tall'
  maxLength?: number
  startIcon?: ReactNode
}

// The one react-hook-form binding for text inputs: label above, error (an i18n key) or hint below, an optional
// character counter (mockup .ad-count) and a leading icon (mockup .input-wrap).
export const FormTextField = <T extends FieldValues>({
  control,
  name,
  label,
  hiddenLabel = false,
  hint,
  type = 'text',
  autoComplete,
  inputMode,
  onSurface = false,
  multiline,
  maxLength,
  startIcon,
}: FormTextFieldProps<T>) => {
  const { t, i18n } = useTranslation()
  const id = useId()
  const count = new Intl.NumberFormat(i18n.language)
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => {
        const error = fieldState.error?.message
        const message = error ? `${id}-error` : hint ? `${id}-hint` : undefined
        const describedBy =
          [message, maxLength === undefined ? undefined : `${id}-count`].filter(Boolean).join(' ') || undefined
        const value = (field.value as string | null | undefined) ?? ''
        return (
          <Field>
            <Label htmlFor={id} srOnly={hiddenLabel}>
              {label}
            </Label>
            <Input
              {...field}
              value={value}
              id={id}
              type={type}
              autoComplete={autoComplete}
              onSurface={onSurface}
              error={error !== undefined}
              multiline={multiline !== undefined}
              minRows={multiline ? 1 : undefined}
              maxRows={multiline === 'tall' ? TALL_MAX_ROWS : undefined}
              data-size={multiline}
              startAdornment={startIcon}
              inputProps={{ inputMode, 'aria-describedby': describedBy, 'aria-invalid': error !== undefined }}
            />
            {(error ?? hint ?? maxLength) !== undefined && (
              <Footer>
                {error ? (
                  <ErrorText id={`${id}-error`}>{t(error)}</ErrorText>
                ) : (
                  hint && (
                    <Typography id={`${id}-hint`} variant="caption">
                      {hint}
                    </Typography>
                  )
                )}
                {maxLength !== undefined && (
                  <Count id={`${id}-count`} variant="caption">
                    {count.format(value.length)} / {count.format(maxLength)}
                  </Count>
                )}
              </Footer>
            )}
          </Field>
        )
      }}
    />
  )
}
