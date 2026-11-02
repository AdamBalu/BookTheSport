import { type MouseEvent, type ReactNode, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { InputBase } from '@mui/material'

import { Button } from 'src/components/Button'
import { SearchIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { SurfaceTrigger } from 'src/components/surface/SurfaceTrigger'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { Heading, PopoverBody, SearchBox } from './AppSelect.styles'
import { SelectListbox } from './SelectListbox'
import { type AppSelectOption, filterOptions, optionId, SEARCH_THRESHOLD } from './selectOption'
import { useListboxNavigation } from './useListboxNavigation'

type AppSelectProps<V extends string> = {
  label: string
  value: V | null
  onChange: (value: V) => void
  options: readonly AppSelectOption<V>[]
  icon?: ReactNode
  placeholder?: string
  heading?: string
  sheetTitle: string
  sheetSubtitle?: string
  field?: boolean
  onSurface?: boolean
  large?: boolean
  // The search field on top however short the list is (a list of people grows: mockup screen-component-dropdown).
  alwaysSearch?: boolean
  // Every option in view on open, with no scrolling inside the popover.
  uncapped?: boolean
  disabled?: boolean
  invalid?: boolean
}

const chosenValues = <V extends string>(value: V | null) => (value === null ? [] : [value])

const focusOnMount = (node: HTMLElement | null) => {
  node?.focus()
}

const selectedIndex = <V extends string>(options: readonly AppSelectOption<V>[], value: V | null) =>
  Math.max(
    0,
    options.findIndex((option) => option.value === value),
  )

export const AppSelect = <V extends string>({
  label,
  value,
  onChange,
  options,
  icon,
  placeholder,
  heading,
  sheetTitle,
  sheetSubtitle,
  field = false,
  onSurface = false,
  large = false,
  alwaysSearch = false,
  uncapped = false,
  disabled = false,
  invalid = false,
}: AppSelectProps<V>) => {
  const { t } = useTranslation()
  const listboxId = useId()
  const sheet = useSheetLayout()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [query, setQuery] = useState('')
  const [pending, setPending] = useState<V | null>(value)
  const searchable = alwaysSearch || options.length > SEARCH_THRESHOLD
  const visible = filterOptions(options, query)
  const current = options.find((option) => option.value === value)
  const pendingOption = options.find((option) => option.value === pending)

  const close = () => {
    setAnchorEl(null)
  }
  const pick = (option: AppSelectOption<V>) => {
    if (sheet) {
      setPending(option.value)
      return
    }
    onChange(option.value)
    close()
  }
  const scrollIntoView = (index: number) => {
    document.getElementById(optionId(listboxId, index))?.scrollIntoView({ block: 'nearest' })
  }
  const { activeIndex, setActiveIndex, onKeyDown } = useListboxNavigation({
    options: visible,
    initialIndex: selectedIndex(options, value),
    typeahead: !searchable,
    onPick: pick,
    onActiveChange: scrollIntoView,
  })

  const open = (event: MouseEvent<HTMLElement>) => {
    setQuery('')
    setPending(value)
    setActiveIndex(selectedIndex(options, value))
    setAnchorEl(event.currentTarget)
  }
  const confirm = () => {
    if (pending !== null) onChange(pending)
    close()
  }

  const body = (
    <>
      {searchable && (
        <SearchBox>
          <InputBase
            inputRef={focusOnMount}
            placeholder={t('components.select.search')}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActiveIndex(0)
            }}
            onKeyDown={onKeyDown}
            startAdornment={<SearchIcon />}
            inputProps={{
              role: 'combobox',
              'aria-label': t('components.select.search'),
              'aria-expanded': true,
              'aria-controls': listboxId,
              'aria-autocomplete': 'list',
              'aria-activedescendant': visible[activeIndex] ? optionId(listboxId, activeIndex) : undefined,
            }}
          />
        </SearchBox>
      )}
      {heading && !sheet && <Heading>{heading}</Heading>}
      <SelectListbox
        id={listboxId}
        label={label}
        options={visible}
        selected={chosenValues(sheet ? pending : value)}
        activeIndex={activeIndex}
        sheet={sheet}
        focusable={!searchable}
        uncapped={uncapped}
        onPick={pick}
        onHover={setActiveIndex}
        onKeyDown={onKeyDown}
      />
    </>
  )

  return (
    <>
      <SurfaceTrigger
        aria-haspopup="listbox"
        aria-label={t('components.select.trigger', {
          label,
          value: current?.fieldLabel ?? current?.label ?? placeholder ?? '',
        })}
        aria-invalid={invalid || undefined}
        expanded={anchorEl !== null}
        disabled={disabled}
        field={field}
        onSurface={onSurface}
        large={large}
        icon={icon}
        text={current?.fieldLabel ?? current?.label ?? placeholder}
        onClick={open}
      />
      <ResponsiveSurface
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={close}
        matchAnchorWidth={field}
        title={sheet ? sheetTitle : label}
        subtitle={sheetSubtitle}
        footer={
          pendingOption && (
            <Button fullWidth onClick={confirm}>
              {t('components.select.confirm', { label: pendingOption.label })}
            </Button>
          )
        }
      >
        {sheet ? body : <PopoverBody>{body}</PopoverBody>}
      </ResponsiveSurface>
    </>
  )
}
