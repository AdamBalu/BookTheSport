import { useId } from 'react'
import { Typography } from '@mui/material'

import { StackCard } from 'src/components/StackCard'

import { CardTitleRow } from './SiteDetailsView.styles'

import type { ReactNode, Ref } from 'react'

type DetailsSectionProps = { title: string; aside?: ReactNode; titleRef?: Ref<HTMLHeadingElement>; children: ReactNode }

// One card of the page (mockup .card.stack with a .t-card title), a landmark named by its title. A `titleRef` makes
// the title a focus target (where focus goes when the focused control disappears).
export const DetailsSection = ({ title, aside, titleRef, children }: DetailsSectionProps) => {
  const titleId = useId()
  return (
    <StackCard component="section" aria-labelledby={titleId}>
      <CardTitleRow>
        <Typography id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined} variant="h2">
          {title}
        </Typography>
        {aside}
      </CardTitleRow>
      {children}
    </StackCard>
  )
}
