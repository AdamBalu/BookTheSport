import { useId } from 'react'
import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { barNonNumberInput, editedNumber, type NumberKind, pasteNumber } from 'src/utils/numberInput'

import { Count, ErrorText, Field, Footer, Input, Label, Unit } from './FormTextField.styles'

import type { HTMLInputTypeAttribute, ReactNode, Ref } from 'react'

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
  unit?: string
  placeholder?: string
  onChange?: (value: string) => void
  // The field shows the error state for a problem a neighbour names (a band overlapping on its "Od" as on its "Do").
  invalid?: boolean
  inputRef?: Ref<HTMLInputElement>
}

// The one react-hook-form binding for text inputs: label above, error (an i18n key) or hint below, an optional
// character counter (mockup .ad-count), a leading icon and a trailing unit (mockup .input-wrap, .unit). `onChange`
// follows an edit (e.g. to adjust other fields).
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
  unit,
  placeholder,
  invalid = false,
  inputRef,
  onChange,
}: FormTextFieldProps<T>) => {
  const { t, i18n } = useTranslation()
  const id = useId()
  const count = new Intl.NumberFormat(i18n.language)
  // A number with its unit in the field takes nothing but the number.
  const numberKind: NumberKind | undefined = unit
    ? inputMode === 'numeric'
      ? 'whole'
      : inputMode === 'decimal'
        ? 'decimal'
        : undefined
    : undefined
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
        const edit = (next: string) => {
          field.onChange(next)
          onChange?.(next)
        }
        return (
          <Field>
            <Label htmlFor={id} srOnly={hiddenLabel}>
              {label}
            </Label>
            <Input
              {...field}
              onChange={(event) => {
                edit(numberKind ? editedNumber(event.target.value, value, numberKind) : event.target.value)
              }}
              value={value}
              id={id}
              inputRef={inputRef}
              type={type}
              autoComplete={autoComplete}
              onSurface={onSurface}
              error={error !== undefined || invalid}
              multiline={multiline !== undefined}
              minRows={multiline ? 1 : undefined}
              maxRows={multiline === 'tall' ? TALL_MAX_ROWS : undefined}
              data-size={multiline}
              startAdornment={startIcon}
              endAdornment={unit && <Unit>{unit}</Unit>}
              placeholder={placeholder}
              inputProps={{
                inputMode,
                onBeforeInput: numberKind && barNonNumberInput(numberKind),
                onPaste: numberKind && pasteNumber(numberKind, unit ? [unit] : [], edit),
                'aria-describedby': describedBy,
                'aria-invalid': error !== undefined || invalid,
              }}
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
