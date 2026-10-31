import { useId } from 'react'

import { Field, Input, Label, Unit } from 'src/components/form/FormTextField.styles'
import { barNonNumberInput, editedNumber, numberInputMode, pasteNumber } from 'src/utils/numberInput'

type AmountFieldProps = {
  label: string
  value: string
  unit: string
  invalid?: boolean
  onChange: (text: string) => void
}

const KIND = 'decimal'

// An amount in the desk's dialog (numberInput.ts, the unit inside). It is no form field: what it shows follows the sum
// and the api's preview, and an edit moves the figure beside it.
export const AmountField = ({ label, value, unit, invalid = false, onChange }: AmountFieldProps) => {
  const id = useId()
  return (
    <Field>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="tnum"
        value={value}
        onSurface
        error={invalid}
        onChange={(event) => {
          onChange(editedNumber(event.target.value, value, KIND))
        }}
        endAdornment={<Unit>{unit}</Unit>}
        inputProps={{
          inputMode: numberInputMode(KIND),
          onBeforeInput: barNonNumberInput(KIND),
          onPaste: pasteNumber(KIND, [unit], onChange),
          'aria-invalid': invalid,
        }}
      />
    </Field>
  )
}
