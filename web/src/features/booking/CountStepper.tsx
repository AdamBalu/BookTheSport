import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { MinusIcon, PlusIcon } from 'src/components/icons/icons'

import { Controls, StepButton, Stepper, Value } from './CountStepper.styles'

type CountStepperProps = { value: number; max: number; onChange: (value: number) => void }

// §18.7 "Počet kurtů": − count +, 1 … max; the ends disable their button (G32).
export const CountStepper = ({ value, max, onChange }: CountStepperProps) => {
  const { t } = useTranslation()
  return (
    <Stepper role="group" aria-labelledby="court-count">
      <Typography id="court-count" variant="subtitle1" component="span">
        {t('booking.slots.count')}
      </Typography>
      <Controls>
        <StepButton
          aria-label={t('booking.slots.fewer')}
          disabled={value <= 1}
          onClick={() => {
            onChange(value - 1)
          }}
        >
          <MinusIcon />
        </StepButton>
        <Value aria-live="polite">{value}</Value>
        <StepButton
          aria-label={t('booking.slots.more')}
          disabled={value >= max}
          onClick={() => {
            onChange(value + 1)
          }}
        >
          <PlusIcon />
        </StepButton>
      </Controls>
    </Stepper>
  )
}
