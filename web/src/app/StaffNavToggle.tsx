import { useTranslation } from 'react-i18next'
import { Tooltip } from '@mui/material'

import { ChevronLeftIcon } from 'src/components/icons/icons'

import { NavLabel, NavToggle } from './StaffLayout.styles'

export const StaffNavToggle = ({ rail, onToggle }: { rail: boolean; onToggle: () => void }) => {
  const { t } = useTranslation()
  const label = t(rail ? 'nav.expand' : 'nav.collapse')
  return (
    <Tooltip title={rail ? label : ''} placement="right">
      <NavToggle rail={rail} aria-label={label} onClick={onToggle}>
        <ChevronLeftIcon />
        <NavLabel rail={rail}>{label}</NavLabel>
      </NavToggle>
    </Tooltip>
  )
}
