import { useId } from 'react'
import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'
import { StackCard } from 'src/components/StackCard'

import type { ReactNode, Ref } from 'react'

const TitleRow = styled('div')(({ theme }) => ({
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: theme.spacing(layout.gap),
}))

type SectionCardProps = { title: string; aside?: ReactNode; titleRef?: Ref<HTMLHeadingElement>; children: ReactNode }

// One card of an editor page (mockup .card.stack with a .t-card title and its action), a landmark named by its
// title. A `titleRef` makes the title a focus target (where focus goes when the focused control disappears).
export const SectionCard = ({ title, aside, titleRef, children }: SectionCardProps) => {
  const titleId = useId()
  return (
    <StackCard component="section" aria-labelledby={titleId}>
      <TitleRow>
        <Typography id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined} variant="h2">
          {title}
        </Typography>
        {aside}
      </TitleRow>
      {children}
    </StackCard>
  )
}
