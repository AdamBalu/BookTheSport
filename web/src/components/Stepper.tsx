import { MinusIcon, PlusIcon } from './icons/icons'
import { Row, StepButton } from './Stepper.styles'

import type { ReactNode } from 'react'

type StepperProps = {
  value: number
  min: number
  max: number
  onChange: (value: number) => void
  label: string
  fewerLabel: string
  moreLabel: string
  children: ReactNode
}

// A number changed one step at a time (mockup: − value +), the value drawn by the caller between the buttons.
export const Stepper = ({ value, min, max, onChange, label, fewerLabel, moreLabel, children }: StepperProps) => (
  <Row role="group" aria-label={label}>
    <StepButton
      size="small"
      aria-label={fewerLabel}
      disabled={value <= min}
      onClick={() => {
        onChange(value - 1)
      }}
    >
      <MinusIcon />
    </StepButton>
    {children}
    <StepButton
      size="small"
      aria-label={moreLabel}
      disabled={value >= max}
      onClick={() => {
        onChange(value + 1)
      }}
    >
      <PlusIcon />
    </StepButton>
  </Row>
)
