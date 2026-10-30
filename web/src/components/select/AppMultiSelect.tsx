import { type MouseEvent, type ReactNode, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'

import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { SurfaceTrigger } from 'src/components/surface/SurfaceTrigger'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { Heading, PopoverBody, TriggerText } from './AppSelect.styles'
import { SelectListbox } from './SelectListbox'
import { type AppSelectOption, scrollToOption } from './selectOption'
import { useListboxNavigation } from './useListboxNavigation'

type AppMultiSelectProps<V extends string> = {
  label: string
  values: readonly V[]
  onChange: (values: V[]) => void
  options: readonly AppSelectOption<V>[]
  heading?: string
  sheetTitle: string
  field?: boolean
  onSurface?: boolean
  summary?: (count: number) => string
  placeholder?: string
  icon?: ReactNode
  // Each option leads with a checkbox (mockup .rcg-box) instead of the trailing tick.
  checkboxes?: boolean
}

const toggled = <V extends string>(values: readonly V[], value: V) =>
  values.includes(value) ? values.filter((item) => item !== value) : [...values, value]

// A dropdown of an open-ended list where several may be chosen (mockup .pop[aria-multiselectable] under .ad-sel):
// each pick toggles one option and the list stays open; on a phone the sheet collects the picks until "Hotovo".
// `summary` names the count instead of the chosen labels ("2 vybrané"), where the labels are listed beside it;
// `placeholder` reads while nothing is chosen; a list too long for the field ends in an ellipsis.
export const AppMultiSelect = <V extends string>({
  label,
  values,
  onChange,
  options,
  heading,
  sheetTitle,
  field = false,
  onSurface = false,
  summary,
  placeholder,
  icon,
  checkboxes = false,
}: AppMultiSelectProps<V>) => {
  const { t } = useTranslation()
  const listboxId = useId()
  const sheet = useSheetLayout()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [pending, setPending] = useState<readonly V[]>(values)
  const chosen = sheet ? pending : values
  const picked = options.filter((option) => values.includes(option.value))
  const text =
    (summary ? summary(picked.length) : picked.map((option) => option.label).join(', ')) || (placeholder ?? '')

  const pick = (option: AppSelectOption<V>) => {
    if (sheet) setPending(toggled(pending, option.value))
    else onChange(toggled(values, option.value))
  }
  const { activeIndex, setActiveIndex, onKeyDown } = useListboxNavigation({
    options,
    initialIndex: 0,
    typeahead: true,
    onPick: pick,
    onActiveChange: scrollToOption(listboxId),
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
      checkboxes={checkboxes}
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
        aria-label={t('components.select.trigger', { label, value: text })}
        expanded={anchorEl !== null}
        field={field}
        onSurface={onSurface}
        icon={icon}
        text={<TriggerText>{text}</TriggerText>}
        onClick={open}
      />
      <ResponsiveSurface
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={close}
        matchAnchorWidth={field}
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
          <PopoverBody>
            {heading && <Heading>{heading}</Heading>}
            {listbox}
          </PopoverBody>
        )}
      </ResponsiveSurface>
    </>
  )
}
