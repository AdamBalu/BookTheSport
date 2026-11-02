import { Typography } from '@mui/material'

import { Loader } from 'src/components/motion/Loader'
import { Hero } from 'src/components/order-confirmation/OrderConfirmation.styles'
import { PageStack } from 'src/components/PageStack'

import { ResultActions, ResultBadge, ResultColumn, WaitingLoader } from './ReturnLayout.styles'

import type { ReactNode } from 'react'

type ReturnLayoutProps = {
  tone: 'accent' | 'warning' | 'danger'
  // What stands at the top: an icon in the state badge, the waiting loader on its own, or a mark of the result's own.
  icon?: ReactNode
  waiting?: boolean
  mark?: ReactNode
  title: string
  message?: string
  actions?: ReactNode
  children?: ReactNode
}

// A result of the return page (mockup .py-result): the badge, what happened, what it was for, and what to do next, all
// in one centred column.
export const ReturnLayout = ({
  tone,
  icon,
  waiting = false,
  mark,
  title,
  message,
  actions,
  children,
}: ReturnLayoutProps) => {
  const top = () => {
    if (mark) return mark
    return waiting ? (
      <WaitingLoader>
        <Loader />
      </WaitingLoader>
    ) : (
      <ResultBadge tone={tone}>{icon}</ResultBadge>
    )
  }
  return (
    <PageStack>
      <ResultColumn>
        <Hero>
          {top()}
          <Typography variant="h1">{title}</Typography>
          {message && (
            <Typography variant="body1" component="p" color="textSecondary" role="status">
              {message}
            </Typography>
          )}
        </Hero>
        {children}
        {actions && <ResultActions>{actions}</ResultActions>}
      </ResultColumn>
    </PageStack>
  )
}
