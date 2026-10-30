import { Typography } from '@mui/material'

import { Badge, Block, InlinePage, Page } from './StateView.styles'

import type { ReactNode } from 'react'

// An icon on a tinted badge, or a mark of its own (the centre's logo on screen-centre-suspended).
type StateVisual =
  { tone: 'accent' | 'warning'; icon: ReactNode; mark?: never } | { mark: ReactNode; tone?: never; icon?: never }

type StateViewProps = StateVisual & {
  title: string
  message: string
  action?: ReactNode
  inline?: boolean
}

// A full-page state before or instead of the app (screen-centre-not-found): badge, page title, caption, action.
export const StateView = ({ title, message, action, inline = false, ...visual }: StateViewProps) => {
  const Frame = inline ? InlinePage : Page
  return (
    <Frame>
      <Block>
        {'mark' in visual ? visual.mark : <Badge tone={visual.tone}>{visual.icon}</Badge>}
        <Typography variant="h1">{title}</Typography>
        <Typography variant="caption" component="p">
          {message}
        </Typography>
        {action}
      </Block>
    </Frame>
  )
}
