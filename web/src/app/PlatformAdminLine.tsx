import { useTranslation } from 'react-i18next'

import { useMe } from 'src/auth/useMe'
import { env } from 'src/config/env'
import { platformConsoleUrl } from 'src/utils/platformConsoleUrl'

import { ConsoleLink, Line } from './PlatformAdminLine.styles'

// A platform admin with no role at this centre sees it as a customer does (XC-20); this says so. Staff and support with a
// grant have their own shells and never get it. Only a hint: the api decides what they may do.
export const PlatformAdminLine = () => {
  const { t } = useTranslation()
  const me = useMe().data
  if (!me?.platformAdmin || me.staff !== null || me.support !== null) return null
  return (
    <Line>
      <span>{t('nav.platformAdminNote')}</span>
      {env.PLATFORM_HOST && (
        <ConsoleLink href={platformConsoleUrl(env.PLATFORM_HOST)}>{t('nav.platformAdminConsole')}</ConsoleLink>
      )}
    </Line>
  )
}
