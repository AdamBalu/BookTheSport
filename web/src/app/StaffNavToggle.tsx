import { useTranslation } from 'react-i18next'

import { ChevronLeftIcon, ChevronRightIcon } from 'src/components/icons/icons'
import { useRailGrowTarget } from 'src/components/rail/useRailGrowTarget'

import { NavLabel, NavToggle } from './StaffLayout.styles'

export const StaffNavToggle = ({ rail, onToggle }: { rail: boolean; onToggle: () => void }) => {
  const { t } = useTranslation()
  const label = t(rail ? 'nav.expand' : 'nav.collapse')
  const grow = useRailGrowTarget({ label, icon: <ChevronRightIcon />, onClick: onToggle, muted: true })
  return (
    <NavToggle rail={rail} aria-label={label} onClick={onToggle} {...grow}>
      <ChevronLeftIcon />
      <NavLabel rail={rail}>{label}</NavLabel>
    </NavToggle>
  )
}
