import { useId } from 'react'
import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { CheckIcon } from 'src/components/icons/icons'

import { ErrorText } from './FormTextField.styles'
import { Card, Check, HiddenInput, Text } from './SelectableCard.styles'

import type { ReactNode } from 'react'

type SelectableCardProps<T extends FieldValues> = {
  control: Control<T>
  name: FieldPath<T>
  flat?: boolean
  children: ReactNode
}

// A boolean form field drawn as a selectable card (consents); its error is an i18n key shown under the card. `flat` is
// the dialog's form of it (mockup .card.flat.selectable): the canvas fill, the round check at the end.
export const SelectableCard = <T extends FieldValues>({
  control,
  name,
  flat = false,
  children,
}: SelectableCardProps<T>) => {
  const { t } = useTranslation()
  const errorId = useId()
  const check = (
    <Check round={flat} aria-hidden>
      <CheckIcon />
    </Check>
  )
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => {
        const error = fieldState.error?.message
        return (
          <>
            <Card invalid={error !== undefined} flat={flat}>
              <HiddenInput
                type="checkbox"
                name={field.name}
                ref={field.ref}
                checked={field.value === true}
                onBlur={field.onBlur}
                onChange={(event) => {
                  field.onChange(event.target.checked)
                }}
                aria-invalid={error !== undefined}
                aria-describedby={error ? errorId : undefined}
              />
              {!flat && check}
              <Text>{children}</Text>
              {flat && check}
            </Card>
            {error && <ErrorText id={errorId}>{t(error)}</ErrorText>}
          </>
        )
      }}
    />
  )
}
