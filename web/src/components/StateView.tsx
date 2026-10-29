import { Typography } from '@mui/material'

import { Badge, Block, InlinePage, Page } from './StateView.styles'

import type { ReactNode } from 'react'

type StateViewProps = {
  tone: 'accent' | 'warning'
  icon: ReactNode
  title: string
  message: string
  action?: ReactNode
  inline?: boolean
}

// A full-page state before or instead of the app (screen-centre-not-found): badge, page title, caption, action.
export const StateView = ({ tone, icon, title, message, action, inline = false }: StateViewProps) => {
  const Frame = inline ? InlinePage : Page
  return (
    <Frame>
      <Block>
        <Badge tone={tone}>{icon}</Badge>
        <Typography variant="h1">{title}</Typography>
        <Typography variant="caption" component="p">
          {message}
        </Typography>
        {action}
      </Block>
    </Frame>
  )
}
