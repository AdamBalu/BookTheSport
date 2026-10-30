import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { CellInput } from 'src/components/CellInput'
import { ErrorText } from 'src/components/form/FormTextField.styles'
import { ToggleSwitch } from 'src/components/ToggleSwitch'

import { Dash, Row } from './HoursRow.styles'

import type { HoursValues } from './hours.schema'

type HoursRowProps = {
  label: string
  value: HoursValues
  onChange?: (value: HoursValues) => void
  error?: string
  disabled?: boolean
  switchable?: boolean
}

// One day of hours (mockup .ad-rg): its name, open or closed, and the times typed as "7:00"; 24:00 ends the day.
export const HoursRow = ({ label, value, onChange, error, disabled = false, switchable = true }: HoursRowProps) => {
  const { t } = useTranslation()
  const id = useId()
  const errorId = `${id}-error`
  const closed = !value.open
  const cell = (field: 'opens' | 'closes', name: string) => (
    <CellInput
      centered
      value={value[field]}
      disabled={disabled || closed}
      error={error !== undefined}
      onChange={(event) => {
        onChange?.({ ...value, [field]: event.target.value })
      }}
      inputProps={{
        'aria-label': name,
        'aria-invalid': error !== undefined,
        'aria-describedby': error ? errorId : undefined,
        inputMode: 'numeric',
      }}
    />
  )
  return (
    <>
      <Row>
        <Typography id={id} variant="subtitle1">
          {label}
        </Typography>
        {switchable ? (
          <ToggleSwitch
            checked={value.open}
            disabled={disabled}
            onChange={(_, open) => {
              onChange?.({ ...value, open })
            }}
            slotProps={{ input: { 'aria-labelledby': id } }}
          />
        ) : (
          <span />
        )}
        {cell('opens', t('openingHours.hours.from', { day: label }))}
        <Dash aria-hidden>–</Dash>
        {cell('closes', t('openingHours.hours.to', { day: label }))}
      </Row>
      {error && <ErrorText id={errorId}>{t(error)}</ErrorText>}
    </>
  )
}
