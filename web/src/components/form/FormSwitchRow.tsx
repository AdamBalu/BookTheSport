import { useId } from 'react'
import { type Control, Controller, type FieldPath, type FieldValues } from 'react-hook-form'
import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { ListRow } from 'src/components/ListSurface.styles'
import { ToggleSwitch } from 'src/components/ToggleSwitch'

const RowText = styled('div')({ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 })

type FormSwitchRowProps<T extends FieldValues> = {
  control: Control<T>
  name: FieldPath<T>
  title: string
  caption?: string
  onChange?: (checked: boolean) => void
}

// A boolean field drawn as a list row (mockup .list .item with .lbl, .cap and .toggle): the switch is named by the
// row's title and caption. Put it in a ListSurface.
export const FormSwitchRow = <T extends FieldValues>({
  control,
  name,
  title,
  caption,
  onChange,
}: FormSwitchRowProps<T>) => {
  const id = useId()
  return (
    <ListRow>
      <RowText id={id}>
        <Typography variant="subtitle1">{title}</Typography>
        {caption && <Typography variant="caption">{caption}</Typography>}
      </RowText>
      <Controller
        name={name}
        control={control}
        render={({ field }) => (
          <ToggleSwitch
            checked={field.value === true}
            onChange={(_, checked) => {
              field.onChange(checked)
              onChange?.(checked)
            }}
            slotProps={{ input: { 'aria-labelledby': id } }}
          />
        )}
      />
    </ListRow>
  )
}
