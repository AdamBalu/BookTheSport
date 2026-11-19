import { useTranslation } from 'react-i18next'

import { useMe } from 'src/auth/useMe'
import { useTrialDaysLeft } from 'src/centre/useTrialDaysLeft'

import { Line, LineAside } from './PlatformAdminLine.styles'

// Design §6 S5: every public page of a trial says it is no real centre; nothing in the centre's settings removes it. The
// trial's own staff also see how long it has left, beside it where there is room; their desk says so on a phone too.
export const TrialRibbon = () => {
  const { t } = useTranslation()
  const daysLeft = useTrialDaysLeft()
  const staff = useMe().data?.staff ?? null
  if (daysLeft === null) return null
  return (
    <Line role="note">
      <span>{t('nav.trialRibbon')}</span>
      {staff && <LineAside>{t('nav.trialDaysLeft', { count: daysLeft })}</LineAside>}
    </Line>
  )
}
