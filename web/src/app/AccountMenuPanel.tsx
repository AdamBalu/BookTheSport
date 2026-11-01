import { useTranslation } from 'react-i18next'
import { useColorScheme } from '@mui/material'

import { UserIcon } from 'src/components/icons/icons'
import { useLanguageSetting } from 'src/features/account/useLanguageSetting'
import { usePreferenceOptions } from 'src/features/account/usePreferenceOptions'

import { MenuEmail, MenuLink, MenuRoot } from './AccountMenu.styles'
import { AccountMenuSegments } from './AccountMenuSegments'
import { focusFirstMenuItem, focusMenu, moveMenuFocus } from './menuFocus'
import { PROFILE_ROUTE } from './routes'

type AccountMenuPanelProps = { email: string; focusFirstItem: boolean; onClose: () => void }

// The theme and the language are the settings Profil shows (screen-customer-nav N6), on the same stores.
export const AccountMenuPanel = ({ email, focusFirstItem, onClose }: AccountMenuPanelProps) => {
  const { t } = useTranslation()
  const { mode, setMode } = useColorScheme()
  const language = useLanguageSetting()
  const { languageOptions, appearanceOptions } = usePreferenceOptions()
  return (
    <MenuRoot
      role="menu"
      aria-label={t('nav.account')}
      tabIndex={-1}
      ref={focusFirstItem ? focusFirstMenuItem : focusMenu}
      onKeyDown={moveMenuFocus}
    >
      <MenuEmail variant="caption" component="p">
        {email}
      </MenuEmail>
      <AccountMenuSegments
        label={t('nav.theme')}
        value={mode ?? 'system'}
        options={appearanceOptions}
        onChange={setMode}
      />
      <AccountMenuSegments
        label={t('account.profile.language')}
        value={language.value}
        options={languageOptions}
        onChange={language.change}
      />
      <MenuLink role="menuitem" to={PROFILE_ROUTE} onClick={onClose}>
        <UserIcon />
        {t('nav.profileSettings')}
      </MenuLink>
    </MenuRoot>
  )
}
