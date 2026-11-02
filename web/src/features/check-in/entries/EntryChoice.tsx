import { useState } from 'react'

import { CheckInButton } from 'src/components/check-in/CheckInPanel.styles'
import { useCheckInCopy } from 'src/components/check-in/useCheckInCopy'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { OnCardButton } from 'src/components/PaperButton'
import { AppSelect } from 'src/components/select/AppSelect'

import { optionKey, selectOption } from './entries.format'

import type { EntryOptionDto } from 'src/api/model'

type EntryChoiceProps = {
  options: readonly EntryOptionDto[]
  // Today's second entry reads as one, and isn't the panel's main action.
  another?: boolean
  pending: boolean
  onTake: (option: EntryOptionDto) => void
}

// G-CM10, G-CM11: the dropdown of what can be taken, the first preselected, and the one press that writes.
export const EntryChoice = ({ options, another = false, pending, onTake }: EntryChoiceProps) => {
  const copy = useCheckInCopy()
  const { t } = copy
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  const picked = options.find((option) => optionKey(option) === pickedKey) ?? options[0]
  if (!picked) return null
  const label = t('entries.panel.from')
  const membership = picked.kind === 'membership'
  const press = () => {
    onTake(picked)
  }
  return (
    <>
      <FieldFrame label={label}>
        <AppSelect
          field
          onSurface
          label={label}
          sheetTitle={label}
          value={optionKey(picked)}
          options={options.map((option) => selectOption(option, copy))}
          onChange={setPickedKey}
        />
      </FieldFrame>
      {another ? (
        <OnCardButton fullWidth loading={pending} onClick={press}>
          {t(membership ? 'entries.panel.record' : 'entries.panel.takeAnother')}
        </OnCardButton>
      ) : (
        <CheckInButton loading={pending} onClick={press}>
          {t(membership ? 'entries.panel.record' : 'entries.panel.take')}
        </CheckInButton>
      )}
    </>
  )
}
