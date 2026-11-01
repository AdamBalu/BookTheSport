import { useRef, useState } from 'react'
import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { type FieldSaveError, runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { ListRow } from 'src/components/ListSurface.styles'
import { RowText } from 'src/components/SplitList.styles'
import { ToggleSwitch } from 'src/components/ToggleSwitch'

// Mockup .list .item: the row's padding, the switch's own target padding counted towards its end.
const SwitchRow = styled(ListRow)(({ theme }) => ({ padding: theme.spacing(7, layout.card / 2, 7, layout.card) }))

type AutosaveSwitchRowProps = {
  label: string
  // What the row says for the switch as it stands now, or a fixed sentence.
  caption: string | ((checked: boolean) => string)
  initial: boolean
  save: (checked: boolean) => Promise<unknown>
  describe: (error: unknown) => FieldSaveError
}

// A list row whose switch saves by itself (mockup .list .item with .py-beside): a refused value stays with the X, whose
// tooltip has the reason and returns to the switch. Put it in a ListSurface.
export const AutosaveSwitchRow = ({ label, caption, initial, save, describe }: AutosaveSwitchRowProps) => {
  const toggle = useRef<HTMLInputElement>(null)
  const [checked, setChecked] = useState(initial)
  const autosave = useFieldAutosave<boolean>({ initial, save, describe })
  return (
    <SwitchRow>
      <RowText>
        <Typography variant="subtitle1" component="span">
          {label}
        </Typography>
        <Typography variant="caption">{typeof caption === 'string' ? caption : caption(checked)}</Typography>
      </RowText>
      <FieldSaveAnchor>
        <ToggleSwitch
          checked={checked}
          onChange={(_, next) => {
            setChecked(next)
            autosave.commit(next)
          }}
          slotProps={{ input: { 'aria-label': label, ref: toggle } }}
        />
        <FieldSaveStatus
          place="label"
          status={autosave.status}
          onAction={() => {
            runFieldSaveAction(autosave.status, { retry: autosave.retry, fix: () => toggle.current?.focus() })
          }}
        />
      </FieldSaveAnchor>
    </SwitchRow>
  )
}
