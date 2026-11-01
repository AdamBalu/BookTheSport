import { Typography } from '@mui/material'

import { SelectableCard } from 'src/components/form/SelectableCard'
import { StackCard } from 'src/components/StackCard'

import { IconRow } from './CustomerCardView.styles'

import type { ReactNode } from 'react'
import type { Control } from 'react-hook-form'

export type AnonymiseChoices = { keepDebt: boolean; keepCredit: boolean; keepPass: boolean }

type KeepFigureProps = {
  control: Control<AnonymiseChoices>
  name: 'keepCredit' | 'keepPass'
  icon: ReactNode
  label: string
  amount: string
  keepLabel: string
  keepCaption: string
}

// G-KC10: a figure that outlives the name, and the tick that leaves it so on purpose. It moves no money (§8.3).
export const KeepFigure = ({ control, name, icon, label, amount, keepLabel, keepCaption }: KeepFigureProps) => (
  <>
    <StackCard>
      <IconRow>
        {icon}
        <Typography variant="subtitle1" className="grow">
          {label}
        </Typography>
        <Typography variant="subtitle1" className="tnum">
          {amount}
        </Typography>
      </IconRow>
    </StackCard>
    <SelectableCard control={control} name={name} flat>
      <Typography variant="subtitle1">{keepLabel}</Typography>
      <Typography variant="caption" component="p">
        {keepCaption}
      </Typography>
    </SelectableCard>
  </>
)
