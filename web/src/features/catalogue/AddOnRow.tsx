import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { TagIcon } from 'src/components/icons/icons'
import { Price, RowText } from 'src/components/SplitList.styles'
import { ToggleSwitch } from 'src/components/ToggleSwitch'

import { addOnCaption } from './catalogue.format'
import { RowButton, ToggleRow } from './ResourcesView.styles'
import { useAddOnOnline } from './useAddOnOnline'

import type { AddOnDto } from 'src/api/model'

type AddOnRowProps = { addOn: AddOnDto; onOpen: (addOn: AddOnDto) => void }

// One add-on (mockup .list .item with .tnum and .toggle): the text and price open its dialog, the switch beside
// them offers it online or at reception only, at once.
export const AddOnRow = ({ addOn, onOpen }: AddOnRowProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const online = useAddOnOnline(addOn)
  return (
    <ToggleRow>
      <RowButton
        onClick={() => {
          onOpen(addOn)
        }}
      >
        <TagIcon />
        <RowText>
          <Typography variant="subtitle1" component="span" noWrap>
            {addOn.name}
          </Typography>
          <Typography variant="caption">{addOnCaption({ ...addOn, onlineEnabled: online.value }, t)}</Typography>
        </RowText>
        <Price>{money(addOn.priceMinor)}</Price>
      </RowButton>
      <ToggleSwitch
        checked={online.value}
        onChange={(_, checked) => {
          online.change(checked)
        }}
        slotProps={{ input: { 'aria-label': t('catalogue.addOns.toggle', { name: addOn.name }) } }}
      />
    </ToggleRow>
  )
}
