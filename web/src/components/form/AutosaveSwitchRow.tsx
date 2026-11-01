import { useState } from 'react'

import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'

import { StatusSwitchRow } from './StatusSwitchRow'

import type { FieldSaveError } from 'src/components/fieldSave/fieldSave'

type AutosaveSwitchRowProps = {
  label: string
  // What the row says for the switch as it stands now, or a fixed sentence.
  caption: string | ((checked: boolean) => string)
  initial: boolean
  save: (checked: boolean) => Promise<unknown>
  describe: (error: unknown) => FieldSaveError
  lockedReason?: string
}

// A list row whose switch saves by itself: a refused value stays with the X. Put it in a ListSurface.
export const AutosaveSwitchRow = ({
  label,
  caption,
  initial,
  save,
  describe,
  lockedReason,
}: AutosaveSwitchRowProps) => {
  const [checked, setChecked] = useState(initial)
  const autosave = useFieldAutosave<boolean>({ initial, save, describe })
  return (
    <StatusSwitchRow
      label={label}
      caption={typeof caption === 'string' ? caption : caption(checked)}
      checked={checked}
      status={autosave.status}
      retry={autosave.retry}
      lockedReason={lockedReason}
      onChange={(next) => {
        setChecked(next)
        autosave.commit(next)
      }}
    />
  )
}
