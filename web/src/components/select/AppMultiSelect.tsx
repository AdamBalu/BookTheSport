import { type MouseEvent, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { SurfaceTrigger } from 'src/components/surface/SurfaceTrigger'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { Heading, PopoverBody } from './AppSelect.styles'
import { SelectListbox } from './SelectListbox'
import { type AppSelectOption, optionId } from './selectOption'
import { useListboxNavigation } from './useListboxNavigation'

type AppMultiSelectProps<V extends string> = {
  label: string
  values: readonly V[]
  onChange: (values: V[]) => void
  options: readonly AppSelectOption<V>[]
  heading?: string
  sheetTitle: string
  placeholder?: string
  field?: boolean
  onSurface?: boolean
}

const toggled = <V extends string>(values: readonly V[], value: V) =>
  values.includes(value) ? values.filter((item) => item !== value) : [...values, value]

// A dropdown of an open-ended list where several may be chosen (mockup .pop[aria-multiselectable] under .ad-sel):
// each pick toggles one option and the list stays open; on a phone the sheet collects the picks until "Hotovo".
export const AppMultiSelect = <V extends string>({
  label,
  values,
  onChange,
  options,
  heading,
  sheetTitle,
  placeholder,
  field = false,
  onSurface = false,
}: AppMultiSelectProps<V>) => {
  const { t } = useTranslation()
  const listboxId = useId()
  const sheet = useSheetLayout()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [pending, setPending] = useState<readonly V[]>(values)
  const chosen = sheet ? pending : values
  const text = options
    .filter((option) => values.includes(option.value))
    .map((option) => option.label)
    .join(', ')

  const pick = (option: AppSelectOption<V>) => {
    if (sheet) setPending(toggled(pending, option.value))
    else onChange(toggled(values, option.value))
  }
  const { activeIndex, setActiveIndex, onKeyDown } = useListboxNavigation({
    options,
    initialIndex: 0,
    typeahead: true,
    onPick: pick,
    onActiveChange: (index) => {
      document.getElementById(optionId(listboxId, index))?.scrollIntoView({ block: 'nearest' })
    },
  })
  const open = (event: MouseEvent<HTMLElement>) => {
    setPending(values)
    setActiveIndex(0)
    setAnchorEl(event.currentTarget)
  }
  const close = () => {
    setAnchorEl(null)
  }

  const listbox = (
    <SelectListbox
      id={listboxId}
      label={label}
      options={options}
      selected={chosen}
      multiselectable
      activeIndex={activeIndex}
      sheet={sheet}
      focusable
      onPick={pick}
      onHover={setActiveIndex}
      onKeyDown={onKeyDown}
    />
  )

  return (
    <>
      <SurfaceTrigger
        aria-haspopup="listbox"
        aria-label={t('components.select.trigger', { label, value: text || (placeholder ?? '') })}
        expanded={anchorEl !== null}
        field={field}
        onSurface={onSurface}
        text={text || placeholder}
        onClick={open}
      />
      <ResponsiveSurface
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={close}
        title={sheet ? sheetTitle : label}
        subtitle={sheet ? heading : undefined}
        footer={
          <Button
            fullWidth
            onClick={() => {
              onChange([...pending])
              close()
            }}
          >
            {t('components.select.done')}
          </Button>
        }
      >
        {sheet ? (
          listbox
        ) : (
          <PopoverBody style={field && anchorEl ? { width: anchorEl.offsetWidth } : undefined}>
            {heading && <Heading>{heading}</Heading>}
            {listbox}
          </PopoverBody>
        )}
      </ResponsiveSurface>
    </>
  )
}
