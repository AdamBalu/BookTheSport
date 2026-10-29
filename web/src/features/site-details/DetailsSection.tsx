import { useId } from 'react'
import { Typography } from '@mui/material'

import { StackCard } from 'src/components/StackCard'

import { CardTitleRow } from './SiteDetailsView.styles'

import type { ReactNode } from 'react'

type DetailsSectionProps = { title: string; aside?: ReactNode; children: ReactNode }

// One card of the page (mockup .card.stack with a .t-card title), a landmark named by its title.
export const DetailsSection = ({ title, aside, children }: DetailsSectionProps) => {
  const titleId = useId()
  return (
    <StackCard component="section" aria-labelledby={titleId}>
      <CardTitleRow>
        <Typography id={titleId} variant="h2">
          {title}
        </Typography>
        {aside}
      </CardTitleRow>
      {children}
    </StackCard>
  )
}
