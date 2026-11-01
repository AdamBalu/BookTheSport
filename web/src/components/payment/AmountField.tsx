import { useId } from 'react'

import { Field, Input, Label, Unit } from 'src/components/form/FormTextField.styles'
import { barNonNumberInput, editedNumber, numberInputMode, type NumberKind, pasteNumber } from 'src/utils/numberInput'

type AmountFieldProps = {
  label: string
  value: string
  unit: string
  invalid?: boolean
  // `whole` where a fraction could not be accepted anyway (a top-up); an amount otherwise reads with its decimals.
  kind?: NumberKind
  placeholder?: string
  onChange: (text: string) => void
}

// An amount in the desk's dialog (numberInput.ts, the unit inside). It is no form field: what it shows follows the sum
// and the api's preview, and an edit moves the figure beside it.
export const AmountField = ({
  label,
  value,
  unit,
  invalid = false,
  kind = 'decimal',
  placeholder,
  onChange,
}: AmountFieldProps) => {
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
          onChange(editedNumber(event.target.value, value, kind))
        }}
        placeholder={placeholder}
        endAdornment={<Unit>{unit}</Unit>}
        inputProps={{
          inputMode: numberInputMode(kind),
          onBeforeInput: barNonNumberInput(kind),
          onPaste: pasteNumber(kind, [unit], onChange),
          'aria-invalid': invalid,
        }}
      />
    </Field>
  )
}
