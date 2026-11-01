import { useRef } from 'react'
import { Tooltip, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { type FieldSaveState, runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { ListRow } from 'src/components/ListSurface.styles'
import { RowText } from 'src/components/SplitList.styles'
import { ToggleSwitch } from 'src/components/ToggleSwitch'

// Mockup .list .item: the row's padding, the switch's own target padding counted towards its end.
const SwitchRow = styled(ListRow)(({ theme }) => ({ padding: theme.spacing(7, layout.card / 2, 7, layout.card) }))

type StatusSwitchRowProps = {
  label: string
  caption?: string
  checked: boolean
  status: FieldSaveState
  retry: () => void
  onChange: (checked: boolean) => void
  // Off and out of reach, with the reason in its tooltip.
  lockedReason?: string
}

// The row of a switch with its save status (mockup .list .item with .py-beside). The X's tooltip has the reason and returns
// to the switch. Its owner decides what a change saves; `AutosaveSwitchRow` is the usual one. Put it in a ListSurface.
export const StatusSwitchRow = ({
  label,
  caption,
  checked,
  status,
  retry,
  onChange,
  lockedReason,
}: StatusSwitchRowProps) => {
  const toggle = useRef<HTMLInputElement>(null)
  const control = (
    <ToggleSwitch
      checked={checked}
      disabled={lockedReason !== undefined}
      onChange={(_, next) => {
        onChange(next)
      }}
      slotProps={{ input: { 'aria-label': label, ref: toggle } }}
    />
  )
  return (
    <SwitchRow>
      <RowText>
        <Typography variant="subtitle1" component="span">
          {label}
        </Typography>
        {caption !== undefined && <Typography variant="caption">{caption}</Typography>}
      </RowText>
      <FieldSaveAnchor>
        {lockedReason === undefined ? (
          control
        ) : (
          <Tooltip title={lockedReason}>
            <span>{control}</span>
          </Tooltip>
        )}
        <FieldSaveStatus
          place="label"
          status={status}
          onAction={() => {
            runFieldSaveAction(status, { retry, fix: () => toggle.current?.focus() })
          }}
        />
      </FieldSaveAnchor>
    </SwitchRow>
  )
}
