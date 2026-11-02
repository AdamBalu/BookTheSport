import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'
import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { PASSES_ROUTE, WALLET_ROUTE } from 'src/app/routes'
import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { useCentreModules } from 'src/centre/useCentre'
import { TabLink } from 'src/components/product-tabs/ProductTabs.styles'
import { Track } from 'src/components/SegmentedControl.styles'

import { usePassesTab } from './usePassesTab'

// Mockup .appbar with the .seg.full under it on the phone; .row.between on the desktop, the .seg beside the title.
const Header = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  [theme.breakpoints.up('md')]: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
}))

const Title = styled('div')({ display: 'flex', alignItems: 'center', minHeight: mockupTokens.space.appBarHeight })

const Tab = styled(TabLink)(({ theme }) => ({
  [theme.breakpoints.down('md')]: { flex: 1 },
})) as typeof TabLink

// The account's two views of what a customer has: the drawn "Kredit | Permanentky" control (credit CP7, screen-account-passes).
// With nothing to show under "Permanentky", or with Kredit off, there is no switch at all; with vouchers alone it reads
// "Poukazy".
export const WalletHeader = ({ title }: { title: string }) => {
  const { t } = useTranslation()
  const { shown, vouchersOnly } = usePassesTab()
  const { credit } = useCentreModules()
  return (
    <Header>
      <Title>
        <Typography variant="h1">{title}</Typography>
      </Title>
      {shown && credit && (
        <nav aria-label={t('nav.wallet')}>
          <Track onSurface={false}>
            <Tab component={NavLink} to={WALLET_ROUTE} end>
              {t('wallet.title')}
            </Tab>
            <Tab component={NavLink} to={PASSES_ROUTE}>
              {t(vouchersOnly ? 'passes.vouchersOnly.title' : 'passes.title')}
            </Tab>
          </Track>
        </nav>
      )}
    </Header>
  )
}
