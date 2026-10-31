import { Typography } from '@mui/material'

import { StateIcon } from 'src/components/StateIcon'

import { MessageCard } from './SelfCheckInView.styles'

import type { ReactNode } from 'react'

type KioskMessageProps = { icon: ReactNode; warn?: boolean; title: string; children?: ReactNode }

// Mockup .card.empty.chk-kres without a tint: the round icon, the title, what follows.
export const KioskMessage = ({ icon, warn = false, title, children }: KioskMessageProps) => (
  <MessageCard role="status">
    <StateIcon warn={warn}>{icon}</StateIcon>
    <Typography variant="h1">{title}</Typography>
    {children}
  </MessageCard>
)
