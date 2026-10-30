import { type MouseEvent, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CalendarIcon, ChevronDownIcon } from 'src/components/icons/icons'
import { SelectListbox } from 'src/components/select/SelectListbox'
import { useListboxNavigation } from 'src/components/select/useListboxNavigation'
import { StatusBadge } from 'src/components/StatusBadge'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { SurfaceTrigger } from 'src/components/surface/SurfaceTrigger'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import { dateRange, isClosed, listState, STATE_TONE } from './priceLists.format'
import { ListPopover, TailButton, TailRule } from './PriceListsView.styles'

import type { PriceListSummaryDto } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

type PriceListSelectProps = {
  lists: readonly PriceListSummaryDto[]
  value: string
  today: string
  onChange: (listId: string) => void
}

type ListOptionsProps = {
  label: string
  options: AppSelectOption[]
  value: string
  sheet: boolean
  onPick: (option: AppSelectOption) => void
}

const ListOptions = ({ label, options, value, sheet, onPick }: ListOptionsProps) => {
  const id = useId()
  const { activeIndex, setActiveIndex, onKeyDown } = useListboxNavigation({
    options,
    initialIndex: Math.max(
      0,
      options.findIndex((option) => option.value === value),
    ),
    typeahead: true,
    onPick,
    onActiveChange: () => undefined,
  })
  return (
    <SelectListbox
      id={id}
      label={label}
      options={options}
      selected={[value]}
      activeIndex={activeIndex}
      sheet={sheet}
      focusable
      onPick={onPick}
      onHover={setActiveIndex}
      onKeyDown={onKeyDown}
    />
  )
}

// G1 "Ceník (období)": the open lists with their dates and state; ended and archived ones behind
// "Ukončené a archivované (N)", muted (open at first when the list on screen is one of them, and it still folds).
export const PriceListSelect = ({ lists, value, today, onChange }: PriceListSelectProps) => {
  const { t, i18n } = useTranslation()
  const sheet = useSheetLayout()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [tailOpen, setTailOpen] = useState(false)
  const label = t('priceLists.list')
  const option = (list: PriceListSummaryDto): AppSelectOption => {
    const state = listState(list.status, false)
    return {
      value: list.id,
      label: list.name,
      caption: dateRange(list.validFrom, list.validTo, i18n.language, t),
      adornment: <StatusBadge tone={STATE_TONE[state]}>{t(`priceLists.state.${state}`)}</StatusBadge>,
    }
  }
  const open = lists.filter((list) => !isClosed(list, today)).map(option)
  const closed = lists.filter((list) => isClosed(list, today)).map((list) => ({ ...option(list), muted: true }))
  const current = lists.find((list) => list.id === value)
  const close = () => {
    setAnchorEl(null)
  }
  const pick = (picked: AppSelectOption) => {
    close()
    if (picked.value !== value) onChange(picked.value)
  }

  return (
    <>
      <SurfaceTrigger
        aria-haspopup="listbox"
        aria-label={t('components.select.trigger', { label, value: current?.name ?? '' })}
        expanded={anchorEl !== null}
        icon={<CalendarIcon />}
        text={current?.name}
        onClick={(event: MouseEvent<HTMLElement>) => {
          setTailOpen(closed.some((entry) => entry.value === value))
          setAnchorEl(event.currentTarget)
        }}
      />
      <ResponsiveSurface open={anchorEl !== null} anchorEl={anchorEl} onClose={close} title={label}>
        <ListPopover>
          {open.length > 0 && <ListOptions label={label} options={open} value={value} sheet={sheet} onPick={pick} />}
          {closed.length > 0 && (
            <>
              {open.length > 0 && <TailRule />}
              <TailButton
                variant="text"
                size="small"
                aria-expanded={tailOpen}
                endIcon={<ChevronDownIcon />}
                onClick={() => {
                  setTailOpen((shown) => !shown)
                }}
              >
                {t('priceLists.closedTail', { count: closed.length })}
              </TailButton>
              {tailOpen && (
                <ListOptions
                  label={t('priceLists.closedTail', { count: closed.length })}
                  options={closed}
                  value={value}
                  sheet={sheet}
                  onPick={pick}
                />
              )}
            </>
          )}
        </ListPopover>
      </ResponsiveSurface>
    </>
  )
}
