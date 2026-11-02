import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip } from '@mui/material'

import { CheckIcon } from 'src/components/icons/icons'
import { useSettled } from 'src/components/motion/useSettled'

import {
  Empty,
  Heading,
  Option,
  OptionBox,
  OptionCaption,
  OptionLabel,
  PopoverList,
  Reason,
  SheetList,
} from './AppSelect.styles'
import { type AppSelectOption, optionId } from './selectOption'

import type { KeyboardEvent } from 'react'

type SelectListboxProps<V extends string> = {
  id: string
  label: string
  options: readonly AppSelectOption<V>[]
  selected: readonly V[]
  multiselectable?: boolean
  checkboxes?: boolean
  activeIndex: number
  sheet: boolean
  focusable: boolean
  uncapped?: boolean
  onPick: (option: AppSelectOption<V>) => void
  onHover: (index: number) => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

// The list opens scrolled to the chosen option; only the list scrolls, never the page under the popover.
const revealSelected = (list: HTMLElement | null) => {
  const option = list?.querySelector<HTMLElement>('[aria-selected="true"]')
  if (list && option) list.scrollTop = option.offsetTop - (list.clientHeight - option.offsetHeight) / 2
}

const revealAndFocus = (list: HTMLElement | null) => {
  revealSelected(list)
  list?.focus()
}

export const SelectListbox = <V extends string>({
  id,
  label,
  options,
  selected,
  multiselectable = false,
  checkboxes = false,
  activeIndex,
  sheet,
  focusable,
  uncapped = false,
  onPick,
  onHover,
  onKeyDown,
}: SelectListboxProps<V>) => {
  const { t } = useTranslation()
  const settled = useSettled()

  const items = options.map((option, index) => {
    const row = (
      <Option
        key={option.value}
        id={optionId(id, index)}
        role="option"
        aria-selected={selected.includes(option.value)}
        aria-disabled={option.disabledReason ? true : undefined}
        data-active={index === activeIndex}
        onClick={() => {
          if (!option.disabledReason) onPick(option)
        }}
        onMouseMove={() => {
          onHover(index)
        }}
      >
        {checkboxes && (
          <OptionBox>
            <CheckIcon className="check" />
          </OptionBox>
        )}
        {option.icon && <span className="lead">{option.icon}</span>}
        <OptionLabel muted={option.muted === true}>
          {option.label}
          {option.disabledReason && (
            <>
              {' '}
              <Reason>· {option.disabledReason}</Reason>
            </>
          )}
          {option.note && (
            <>
              {' '}
              <Reason>· {option.note}</Reason>
            </>
          )}
          {option.caption && <OptionCaption>{option.caption}</OptionCaption>}
        </OptionLabel>
        {option.adornment}
        {!checkboxes && <CheckIcon className="check" />}
      </Option>
    )
    const shown = option.tooltip ? (
      <Tooltip key={option.value} title={option.tooltip} placement="right" disableInteractive describeChild>
        {row}
      </Tooltip>
    ) : (
      row
    )
    return option.group !== undefined && option.group !== options[index - 1]?.group ? (
      <Fragment key={option.value}>
        <Heading role="presentation">{option.group}</Heading>
        {shown}
      </Fragment>
    ) : (
      shown
    )
  })

  const listProps = {
    id,
    role: 'listbox',
    'aria-label': label,
    'aria-multiselectable': multiselectable || undefined,
    ...(focusable
      ? {
          ref: revealAndFocus,
          tabIndex: 0,
          onKeyDown,
          'aria-activedescendant': options[activeIndex] ? optionId(id, activeIndex) : undefined,
        }
      : { ref: revealSelected }),
  }

  const list = sheet ? (
    <SheetList settled={settled} {...listProps}>
      {items}
    </SheetList>
  ) : (
    <PopoverList uncapped={uncapped} {...listProps}>
      {items}
    </PopoverList>
  )
  return (
    <>
      {list}
      {options.length === 0 && <Empty role="status">{t('components.select.noResults')}</Empty>}
    </>
  )
}
