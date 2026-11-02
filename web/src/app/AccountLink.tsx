import { useTranslation } from 'react-i18next'
import { useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { useMe } from 'src/auth/useMe'
import { useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Avatar } from 'src/components/Avatar'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { HiddenText } from 'src/components/visuallyHidden'
import { initials } from 'src/utils/initials'

import { Entry, Figure, FigureValue, Name, Who } from './AccountLink.styles'
import { PROFILE_ROUTE } from './routes'

const MINOR_PER_MAJOR = 100

// screen-customer-nav N1, N6 to N9: the name at this centre and the credit here, a link to the profile. Someone without a
// profile at this centre gets no link, so the wallet is never asked. The name is there at once; the figure fades in on its
// reserved line, and a failed read leaves only the name. With Kredit off there is no figure and no line for it (G-CM6). A
// profile with no name shows the sign-in e-mail.
export const AccountLink = () => {
  const { t } = useTranslation()
  const theme = useTheme()
  const money = useMoney()
  const me = useMe().data
  const profile = me?.profile ?? null
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })
  const { credit } = useCentreModules()
  const wallet = useWalletGetWallet({ query: { enabled: credit && desktop && profile !== null, retry: false } })
  if (!me || !profile) return null
  const { email } = me.account
  const name = `${profile.firstName} ${profile.lastName}`.trim() || email
  return (
    <Entry to={PROFILE_ROUTE}>
      <Avatar aria-hidden>{initials(name === email ? email.charAt(0) : name)}</Avatar>
      <Who>
        <HiddenText>{t('nav.account')}</HiddenText>
        <Name>{name}</Name>
        {credit && (wallet.data !== undefined || wallet.isPending) && (
          <Figure>
            {wallet.data && (
              <FigureValue>
                <NumberGlide value={wallet.data.balanceMinor} format={money} step={MINOR_PER_MAJOR} />
              </FigureValue>
            )}
          </Figure>
        )}
      </Who>
    </Entry>
  )
}
