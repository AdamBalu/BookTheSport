import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'

import { RuleCell } from './RuleCell'

import type { Codec } from './bookingRules.format'
import type { SavedRules } from './bookingRules.saved'
import type { RulesForm } from './useRulesForm'

type CellName = 'holdMinutes' | 'noShowFee' | 'count' | 'periodDays' | 'deposit'

type AutosaveCellProps = {
  form: RulesForm
  name: CellName
  // Cells whose rules read this one too: the deposit is required while the count is above 0.
  alsoCheck?: CellName[]
  label: string
  codec: Codec
  read: (body: SavedRules['body']) => number
  write: (body: SavedRules['body'], value: number) => SavedRules['body']
  centered?: boolean
  disabled?: boolean
  errorId: string
}

// A rules cell that saves on its own (AS1–AS3): on blur or Enter, once valid, as the saved rules plus its value; the
// status slot follows it in the row's grid. A value the client refuses stays inline under the row and is not saved.
export const AutosaveCell = ({
  form,
  name,
  alsoCheck = [],
  label,
  codec,
  read,
  write,
  centered,
  disabled,
  errorId,
}: AutosaveCellProps) => {
  const { control, trigger, getValues, setFocus } = form.methods
  const autosave = useFieldAutosave<number>({
    initial: read(form.saver.saved().body),
    save: (value) => form.saver.apply((state) => ({ ...state, body: write(state.body, value) })),
    describe: form.saver.describe,
  })
  const commit = async () => {
    if (!(await trigger([name, ...alsoCheck]))) return
    const value = codec.parse(getValues(name))
    if (value !== null) autosave.commit(value)
  }
  return (
    <>
      <RuleCell
        control={control}
        name={name}
        label={label}
        codec={codec}
        centered={centered}
        disabled={disabled}
        errorId={errorId}
        onCommit={() => void commit()}
      />
      <FieldSaveStatus
        status={autosave.status}
        onAction={() => {
          runFieldSaveAction(autosave.status, {
            retry: autosave.retry,
            fix: () => {
              setFocus(name)
            },
          })
        }}
      />
    </>
  )
}
