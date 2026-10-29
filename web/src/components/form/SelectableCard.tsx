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
  children: ReactNode
}

// A boolean form field drawn as a selectable card (consents); its error is an i18n key shown under the card.
export const SelectableCard = <T extends FieldValues>({ control, name, children }: SelectableCardProps<T>) => {
  const { t } = useTranslation()
  const errorId = useId()
  return (
    <Controller
      name={name}
      control={control}
      render={({ field, fieldState }) => {
        const error = fieldState.error?.message
        return (
          <>
            <Card invalid={error !== undefined}>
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
              <Check aria-hidden>
                <CheckIcon />
              </Check>
              <Text>{children}</Text>
            </Card>
            {error && <ErrorText id={errorId}>{t(error)}</ErrorText>}
          </>
        )
      }}
    />
  )
}
