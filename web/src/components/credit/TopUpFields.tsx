import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { useCurrencySign, useMoney } from 'src/centre/useMoney'
import { ErrorText, Field, Input, Label, Unit } from 'src/components/form/FormTextField.styles'
import { Chips, PillChip } from 'src/components/PillChip.styles'
import { barNonNumberInput, editedNumber, numberInputMode, pasteNumber } from 'src/utils/numberInput'

import { customInRange, customMinor, type TopUpChoice } from './topUpChoice'

import type { Ref } from 'react'
import type { CreditTopUpOptionsDto } from 'src/api/model'

const KIND = 'whole'

const Fields = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
}))

const AmountChips = styled(Chips)({ flexWrap: 'wrap', fontVariantNumeric: 'tabular-nums' })

type TopUpFieldsProps = {
  label: string
  options: CreditTopUpOptionsDto
  value: TopUpChoice
  onChange: (choice: TopUpChoice) => void
  onSurface?: boolean
  inputRef?: Ref<HTMLInputElement>
}

// The amount of a top-up (G-KC1, G-KC5): the centre's amounts as chips, and "Jiná částka" in whole units where the
// centre allows one. Choosing one clears the other. A range error waits for the field to be left, because a typed 750
// passes through 7 and 75, unless the digits are already above the maximum.
export const TopUpFields = ({ label, options, value, onChange, onSurface = false, inputRef }: TopUpFieldsProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const unit = useCurrencySign()
  const id = useId()
  const [left, setLeft] = useState(false)
  const { presetsMinor, custom } = options
  const minor = customMinor(value)
  const invalid = minor !== null && !customInRange(minor, options) && (left || minor > (custom?.maxMinor ?? 0))
  const setCustom = (customText: string) => {
    setLeft(false)
    onChange({ presetMinor: null, customText })
  }
  const range = custom && t('credit.topUp.range', { min: money(custom.minMinor), max: money(custom.maxMinor) })
  return (
    <Fields>
      {presetsMinor.length > 0 && (
        <AmountChips role="group" aria-label={label}>
          {presetsMinor.map((preset) => (
            <PillChip
              key={preset}
              onSurface={onSurface}
              aria-pressed={value.presetMinor === preset}
              onClick={() => {
                onChange({ presetMinor: preset, customText: '' })
              }}
            >
              {money(preset)}
            </PillChip>
          ))}
        </AmountChips>
      )}
      {custom && (
        <Field>
          <Label htmlFor={id}>{t('credit.topUp.custom')}</Label>
          <Input
            id={id}
            inputRef={inputRef}
            className="tnum"
            value={value.customText}
            onSurface={onSurface}
            error={invalid}
            placeholder={t('credit.topUp.customPlaceholder')}
            onChange={(event) => {
              setCustom(editedNumber(event.target.value, value.customText, KIND))
            }}
            onBlur={() => {
              setLeft(true)
            }}
            endAdornment={<Unit>{unit}</Unit>}
            inputProps={{
              inputMode: numberInputMode(KIND),
              onBeforeInput: barNonNumberInput(KIND),
              onPaste: pasteNumber(KIND, [unit], setCustom),
              'aria-invalid': invalid,
              'aria-describedby': `${id}-range`,
            }}
          />
          {invalid ? (
            <ErrorText id={`${id}-range`} className="tnum">
              {range}
            </ErrorText>
          ) : (
            <Typography id={`${id}-range`} variant="caption" component="p" className="tnum">
              {range}
            </Typography>
          )}
        </Field>
      )}
    </Fields>
  )
}
