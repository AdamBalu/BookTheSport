import { Fragment, useId } from 'react'
import { Typography } from '@mui/material'

import { Grid2 } from 'src/components/Grid2'
import { Grid3 } from 'src/components/Grid3'
import { CheckIcon } from 'src/components/icons/icons'

import { ChoiceStack, ChoiceText } from './ChoiceCards.styles'
import { Field, Label } from './FormTextField.styles'
import { Card, Check, HiddenInput } from './SelectableCard.styles'

import type { ReactNode } from 'react'

export type ChoiceOption = {
  value: string
  title: ReactNode
  caption: ReactNode
  icon?: ReactNode
  disabled?: boolean
  // A line under the option's card: why it is disabled (G-B13).
  note?: ReactNode
}

type ChoiceGroupProps = {
  name: string
  label: string
  srOnlyLabel?: boolean
  stacked?: boolean
  stackOnPhone?: boolean
  spanOdd?: boolean
  threeInRow?: boolean
  raised?: boolean
  options: ChoiceOption[]
  value: string | null
  onChange: (value: string) => void
  onReselect?: () => void
  onBlur?: () => void
}

// A single choice drawn as flat selectable cards with a round check (mockup .card.flat.selectable in a dialog): two
// columns, or `stacked` under each other (mockup .stack[data-select-group="single"]); `raised` draws paper cards
// (mockup .card.tap.selectable); `stackOnPhone` keeps the two columns from the sm breakpoint on; `spanOdd` widens a lone
// last card. An option may lead with an icon (mockup .selectable > .ti). A disabled option is dimmed (mockup .ad-off) and cannot be chosen. A checked
// radio has no change event, so `onReselect` hears the tap on the chosen option.
export const ChoiceGroup = ({
  name,
  label,
  srOnlyLabel = false,
  stacked = false,
  stackOnPhone = false,
  spanOdd = false,
  threeInRow = false,
  raised = false,
  options,
  value,
  onChange,
  onReselect,
  onBlur,
}: ChoiceGroupProps) => {
  const labelId = useId()
  const cards = options.map((option) => (
    <Fragment key={option.value}>
      <Card flat={!raised}>
        <HiddenInput
          type="radio"
          name={name}
          value={option.value}
          checked={value === option.value}
          disabled={option.disabled}
          onChange={() => {
            onChange(option.value)
          }}
          onClick={() => {
            if (value === option.value) onReselect?.()
          }}
          onBlur={onBlur}
        />
        {option.icon}
        <ChoiceText>
          <Typography variant="subtitle1" component="span">
            {option.title}
          </Typography>
          {option.caption !== null && <Typography variant="caption">{option.caption}</Typography>}
        </ChoiceText>
        <Check round aria-hidden>
          <CheckIcon />
        </Check>
      </Card>
      {option.note}
    </Fragment>
  ))
  return (
    <Field role="radiogroup" aria-labelledby={labelId}>
      <Label as="span" id={labelId} srOnly={srOnlyLabel}>
        {label}
      </Label>
      {threeInRow && <Grid3>{cards}</Grid3>}
      {!threeInRow &&
        (stacked ? (
          <ChoiceStack>{cards}</ChoiceStack>
        ) : (
          <Grid2 stackOnPhone={stackOnPhone} spanOdd={spanOdd}>
            {cards}
          </Grid2>
        ))}
    </Field>
  )
}
