import { Typography } from '@mui/material'

import { Badge, Block, Page } from './StateView.styles'

import type { ReactNode } from 'react'

type StateViewProps = {
  tone: 'accent' | 'warning'
  icon: ReactNode
  title: string
  message: string
  action?: ReactNode
}

// A full-page state before or instead of the app (screen-centre-not-found): badge, page title, caption, action.
export const StateView = ({ tone, icon, title, message, action }: StateViewProps) => (
  <Page>
    <Block>
      <Badge tone={tone}>{icon}</Badge>
      <Typography variant="h1">{title}</Typography>
      <Typography variant="caption" component="p">
        {message}
      </Typography>
      {action}
    </Block>
  </Page>
)
