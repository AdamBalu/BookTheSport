import { type KeyboardEvent, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '@mui/material'

import { type FieldSaveState, runFieldSaveAction } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { FieldSaveAnchor } from 'src/components/fieldSave/FieldSaveStatus.styles'
import { Unit } from 'src/components/form/FormTextField.styles'
import { CloseIcon } from 'src/components/icons/icons'
import { AppSelect } from 'src/components/select/AppSelect'
import { barNonNumberInput, editedNumber, numberInputMode, pasteNumber } from 'src/utils/numberInput'

import { ItemGrid, UsesInput } from './ProductsView.styles'

import type { ItemRowValues } from './product.schema'
import type { AppSelectOption } from 'src/components/select/selectOption'

const USES_UNIT = '×'

type PassItemRowProps = {
  row: ItemRowValues
  options: readonly AppSelectOption[]
  status: FieldSaveState
  invalid: boolean
  removable: boolean
  onRetry: () => void
  onPick: (activityId: string) => void
  onUses: (uses: string) => void
  onCommit: () => void
  onRemove: () => void
}

// Mockup .pv-svc: the service in a dropdown, its uses with the unit inside and the status at the cell's start. The X of a
// refused count returns to it; the field keeps its value.
export const PassItemRow = ({
  row,
  options,
  status,
  invalid,
  removable,
  onRetry,
  onPick,
  onUses,
  onCommit,
  onRemove,
}: PassItemRowProps) => {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const name = options.find((option) => option.value === row.activityId)?.label ?? ''
  return (
    <ItemGrid single={!removable}>
      <AppSelect
        field
        onSurface
        label={t('products.items.service')}
        sheetTitle={t('products.items.service')}
        placeholder={t('products.items.servicePlaceholder')}
        value={row.activityId}
        options={options}
        onChange={onPick}
      />
      <FieldSaveAnchor>
        <UsesInput
          fullWidth
          inputRef={input}
          value={row.uses}
          error={invalid}
          endAdornment={<Unit>{USES_UNIT}</Unit>}
          onChange={(event) => {
            onUses(editedNumber(event.target.value, row.uses, 'whole'))
          }}
          onBlur={onCommit}
          inputProps={{
            'aria-label': t('products.items.uses', { name }),
            'aria-invalid': invalid,
            inputMode: numberInputMode('whole'),
            autoComplete: 'off',
            onBeforeInput: barNonNumberInput('whole'),
            onPaste: pasteNumber('whole', [USES_UNIT], onUses),
            onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              event.currentTarget.blur()
            },
          }}
        />
        <FieldSaveStatus
          place="cell"
          status={status}
          onAction={() => {
            runFieldSaveAction(status, { retry: onRetry, fix: () => input.current?.focus() })
          }}
        />
      </FieldSaveAnchor>
      {removable && (
        <IconButton aria-label={t('products.items.remove', { name })} onClick={onRemove}>
          <CloseIcon />
        </IconButton>
      )}
    </ItemGrid>
  )
}
