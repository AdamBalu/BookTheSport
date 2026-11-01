import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'

import { creditSettingsPatchBodyPresetsMinorMax } from 'src/api/zod/credit-settings/credit-settings.zod'
import { runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { useFieldAutosave } from 'src/components/fieldSave/useFieldAutosave'
import { useSaveQueue } from 'src/components/fieldSave/useSaveQueue'
import { PlusIcon } from 'src/components/icons/icons'

import { AddAmount, Fields, GrowTitle } from './CreditSettings.styles'
import { PresetRow } from './PresetRow'
import { useCreditSettingsSave } from './useCreditSettingsSave'

type Row = { key: number; minor: number | null }

// "Nabízené částky" (G-KC7): the api replaces the whole list, so each save sends what every row holds at that moment,
// one save at a time. A row's value counts once typed; if the api refuses it, the row's X stays and the list goes back.
export const PresetRows = ({ presets }: { presets: readonly number[] }) => {
  const { t } = useTranslation()
  const { save, describe } = useCreditSettingsSave()
  const [rows, setRows] = useState<Row[]>(() => presets.map((minor, key) => ({ key, minor })))
  const current = useRef(rows)
  const nextKey = useRef(presets.length)
  const queue = useSaveQueue()
  const box = useRef<HTMLDivElement>(null)
  const add = useRef<HTMLButtonElement>(null)

  const show = (next: Row[]) => {
    current.current = next
    flushSync(() => {
      setRows(next)
    })
  }
  const send = () => queue(() => save({ presetsMinor: current.current.flatMap(({ minor }) => minor ?? []) }))
  const withValue = (key: number, minor: number | null) => {
    current.current = current.current.map((row) => (row.key === key ? { ...row, minor } : row))
    setRows(current.current)
  }
  // A removed row has no field left to show its status, so it shows on the list's title.
  const removal = useFieldAutosave<number>({ initial: -1, save: send, describe })

  return (
    <Fields>
      <FieldSaveAnchor>
        <GrowTitle variant="subtitle1" component="p">
          {t('creditSettings.presets.title')}
        </GrowTitle>
        <FieldSaveStatus
          place="title"
          status={removal.status}
          onAction={() => {
            runFieldSaveAction(removal.status, { retry: removal.retry, fix: () => add.current?.focus() })
          }}
        />
      </FieldSaveAnchor>
      <Fields ref={box}>
        {rows.map(({ key, minor }) => (
          <PresetRow
            key={key}
            minor={minor}
            taken={(value) => current.current.some((row) => row.key !== key && row.minor === value)}
            describe={describe}
            save={(value) => {
              const before = current.current.find((row) => row.key === key)?.minor ?? null
              withValue(key, value)
              return send().catch((error: unknown) => {
                withValue(key, before)
                throw error
              })
            }}
            onRemove={() => {
              show(current.current.filter((row) => row.key !== key))
              add.current?.focus()
              if (minor !== null) removal.commit(key)
            }}
          />
        ))}
      </Fields>
      {rows.length < creditSettingsPatchBodyPresetsMinorMax && (
        <div>
          <AddAmount
            ref={add}
            variant="text"
            size="small"
            startIcon={<PlusIcon />}
            onClick={() => {
              show([...current.current, { key: nextKey.current, minor: null }])
              nextKey.current += 1
              Array.from(box.current?.querySelectorAll('input') ?? [])
                .at(-1)
                ?.focus()
            }}
          >
            {t('creditSettings.presets.add')}
          </AddAmount>
        </div>
      )}
    </Fields>
  )
}
