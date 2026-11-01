import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { Fade, Popover, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { useMe } from 'src/auth/useMe'
import { useMoney } from 'src/centre/useMoney'
import { Avatar } from 'src/components/Avatar'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { useSurfaceDurations } from 'src/components/surface/useSurfaceDurations'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { HiddenText } from 'src/components/visuallyHidden'
import { initials } from 'src/utils/initials'

import { BarAccountButton, BarWho, Chevron, Email, Figure, FigureValue, MenuPaper } from './AccountMenu.styles'
import { AccountMenuPanel } from './AccountMenuPanel'
import { SideAccountButton, SideLabel } from './CustomerSideNav.styles'

type Placement = 'bar' | 'side'

const MINOR_PER_MAJOR = 100

const FORMS = {
  bar: {
    Trigger: BarAccountButton,
    Who: BarWho,
    anchorOrigin: { vertical: 'bottom', horizontal: 'right' },
    transformOrigin: { vertical: 'top', horizontal: 'right' },
  },
  side: {
    Trigger: SideAccountButton,
    Who: SideLabel,
    anchorOrigin: { vertical: 'top', horizontal: 'right' },
    transformOrigin: { vertical: 'top', horizontal: 'left' },
  },
} as const

// screen-customer-nav N1, N3 to N11: who is signed in and their credit here, opening the theme, the language and the way
// to the profile. Someone without a profile at this centre gets no button, as before, so the wallet is never asked. The
// e-mail is there at once; the figure fades in on its reserved line, and a failed read leaves only the e-mail.
export const AccountMenu = ({ placement }: { placement: Placement }) => {
  const { t } = useTranslation()
  const theme = useTheme()
  const money = useMoney()
  const me = useMe().data
  const profile = me?.profile ?? null
  const { exitOnly } = useSurfaceDurations()
  const { pathname } = useLocation()
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })
  const wallet = useWalletGetWallet({ query: { enabled: desktop && profile !== null, retry: false } })
  // Tied to the page it opened on, so any navigation closes it.
  const [opened, setOpened] = useState<{ anchor: HTMLElement; on: string; byKeyboard: boolean } | null>(null)
  const open = opened?.on === pathname
  const anchor = useLastNonNull(opened?.anchor ?? null)
  if (!me || !profile) return null
  const { Trigger, Who, anchorOrigin, transformOrigin } = FORMS[placement]
  const close = () => {
    setOpened(null)
  }
  return (
    <>
      <Trigger
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          setOpened({ anchor: event.currentTarget, on: pathname, byKeyboard: event.detail === 0 })
        }}
      >
        <Avatar aria-hidden>{initials(profile.firstName, profile.lastName)}</Avatar>
        <Who>
          <HiddenText>{t('nav.account')}</HiddenText>
          <Email>{me.account.email}</Email>
          {(wallet.data !== undefined || wallet.isPending) && (
            <Figure>
              {wallet.data && (
                <FigureValue>
                  <NumberGlide value={wallet.data.balanceMinor} format={money} step={MINOR_PER_MAJOR} />
                </FigureValue>
              )}
            </Figure>
          )}
        </Who>
        <Chevron aria-hidden />
      </Trigger>
      <Popover
        open={open}
        anchorEl={anchor}
        onClose={close}
        anchorOrigin={anchorOrigin}
        transformOrigin={transformOrigin}
        slots={{ transition: Fade, paper: MenuPaper }}
        slotProps={{
          transition: { timeout: exitOnly },
          paper: { elevation: 0, 'data-placement': placement } as object,
        }}
      >
        <AccountMenuPanel email={me.account.email} focusFirstItem={opened?.byKeyboard === true} onClose={close} />
      </Popover>
    </>
  )
}
