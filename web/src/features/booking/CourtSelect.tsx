import { type MouseEvent, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, ButtonBase } from '@mui/material'
import { styled } from '@mui/material/styles'

import { focusRing } from 'src/app/theme'
import { tokens } from 'src/app/tokens'
import { Heading, PopoverBody } from 'src/components/select/AppSelect.styles'
import { OptionAttributes } from 'src/components/select/OptionAttributes'
import { SelectListbox } from 'src/components/select/SelectListbox'
import { scrollToOption } from 'src/components/select/selectOption'
import { useCourtAttributes } from 'src/components/select/useCourtAttributes'
import { useListboxNavigation } from 'src/components/select/useListboxNavigation'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'

import type { SlotResourceDto } from 'src/api/model'

// Mockup .cap a: the summary's inline "změnit kurt", with a 44 px target that keeps the caption's line height.
const ChangeLink = styled(ButtonBase)(({ theme }) => ({
  minHeight: tokens.space.minTarget,
  margin: theme.spacing(-7, 0),
  font: 'inherit',
  fontWeight: tokens.type.label.weight,
  color: theme.vars.palette.accentInk,
  verticalAlign: 'baseline',
  '&:hover': { textDecoration: 'underline' },
  ...focusRing(theme),
}))

type CourtSelectProps = {
  time: string
  courts: readonly SlotResourceDto[]
  count: number
  value: readonly string[]
  onChange: (resourceIds: string[]) => void
}

const toggled = (values: readonly string[], value: string) =>
  values.includes(value) ? values.filter((item) => item !== value) : [...values, value]

// "změnit kurt" (G7): the courts free at the chosen time with their attributes, one pick closes it. "změnit kurty"
// (G33): exactly `count` of them, checked one by one; "Hotovo" stays disabled until that many are chosen.
export const CourtSelect = ({ time, courts, count, value, onChange }: CourtSelectProps) => {
  const { t } = useTranslation()
  const listboxId = useId()
  const sheet = useSheetLayout()
  const attributesOf = useCourtAttributes()
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const [pending, setPending] = useState<readonly string[]>(value)
  const single = count === 1
  const options = courts.map((court) => ({
    value: court.id,
    label: court.name,
    adornment: <OptionAttributes items={attributesOf(court)} />,
  }))
  const close = () => {
    setAnchorEl(null)
  }
  const pick = (option: { value: string }) => {
    if (!single) setPending(toggled(pending, option.value))
    else if (sheet) setPending([option.value])
    else {
      onChange([option.value])
      close()
    }
  }
  const { activeIndex, setActiveIndex, onKeyDown } = useListboxNavigation({
    options,
    initialIndex: 0,
    typeahead: true,
    onPick: pick,
    onActiveChange: scrollToOption(listboxId),
  })
  const open = (event: MouseEvent<HTMLElement>) => {
    setPending(value)
    setActiveIndex(0)
    setAnchorEl(event.currentTarget)
  }
  const heading = single ? t('booking.courtSelect.heading', { time }) : t('booking.courtSelect.pick', { time, count })
  const label = t('booking.courtSelect.label', { count })
  const listbox = (
    <SelectListbox
      id={listboxId}
      label={label}
      options={options}
      selected={single && !sheet ? value : pending}
      multiselectable={!single}
      activeIndex={activeIndex}
      sheet={sheet}
      focusable
      onPick={pick}
      onHover={setActiveIndex}
      onKeyDown={onKeyDown}
    />
  )
  const done = (single ? sheet : true) && (
    <Button
      fullWidth
      disabled={pending.length !== count}
      onClick={() => {
        onChange([...pending])
        close()
      }}
    >
      {t('booking.courtSelect.done')}
    </Button>
  )

  return (
    <>
      <ChangeLink aria-haspopup="listbox" aria-expanded={anchorEl !== null} onClick={open}>
        {t('booking.summary.changeCourt', { count })}
      </ChangeLink>
      <ResponsiveSurface
        open={anchorEl !== null}
        anchorEl={anchorEl}
        onClose={close}
        title={sheet ? label : heading}
        subtitle={sheet ? heading : undefined}
        footer={done || undefined}
      >
        {sheet ? (
          listbox
        ) : (
          <PopoverBody>
            <Heading>{heading}</Heading>
            {listbox}
          </PopoverBody>
        )}
      </ResponsiveSurface>
    </>
  )
}
