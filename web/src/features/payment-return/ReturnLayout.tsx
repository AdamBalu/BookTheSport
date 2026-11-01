import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { mockupTokens } from 'src/app/tokens'
import { Loader } from 'src/components/motion/Loader'
import { ActionStack, Hero, Narrow } from 'src/components/order-confirmation/OrderConfirmation.styles'
import { PageStack } from 'src/components/PageStack'
import { Badge } from 'src/components/StateView.styles'

import type { ReactNode } from 'react'

// Mockup .py-ic: the state badge with its larger icon.
const ResultBadge = styled(Badge)({
  '& > svg': { width: mockupTokens.checkout.okIcon, height: mockupTokens.checkout.okIcon },
})

const WaitingLoader = styled('div')(({ theme }) => ({ color: theme.vars.palette.accentInk }))

type ReturnLayoutProps = {
  tone: 'accent' | 'warning' | 'danger'
  // What stands at the top: an icon in the state badge, or the waiting loader on its own.
  icon?: ReactNode
  waiting?: boolean
  title: string
  message?: string
  actions?: ReactNode
  children?: ReactNode
}

// A result of the return page (mockup .py-result): the badge, what happened, what it was for, and what to do next.
export const ReturnLayout = ({ tone, icon, waiting = false, title, message, actions, children }: ReturnLayoutProps) => (
  <PageStack>
    <Hero>
      {waiting ? (
        <WaitingLoader>
          <Loader />
        </WaitingLoader>
      ) : (
        <ResultBadge tone={tone}>{icon}</ResultBadge>
      )}
      <Typography variant="h1">{title}</Typography>
      {message && (
        <Typography variant="body1" component="p" color="textSecondary" role="status">
          {message}
        </Typography>
      )}
    </Hero>
    <Narrow>
      {children}
      {actions && <ActionStack>{actions}</ActionStack>}
    </Narrow>
  </PageStack>
)
