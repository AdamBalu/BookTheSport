import { Skeleton } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { HiddenText } from 'src/components/visuallyHidden'

import { PanelBody, Stack, Who } from './CheckInPanel.styles'

const { checkIn: ck } = mockupTokens

export const ResultSkeleton = ({ label }: { label: string }) => (
  <PanelBody>
    <HiddenText role="status">{label}</HiddenText>
    <Skeleton variant="rounded" width={ck.skeletonBadge} height={mockupTokens.space.badgeHeight} aria-hidden />
    <Who aria-hidden>
      <Skeleton variant="circular" width={ck.avatar} height={ck.avatar} />
      <div className="grow">
        <Skeleton variant="text" width={ck.skeletonName} />
        <Skeleton variant="text" width={ck.skeletonLine} />
        <Skeleton variant="text" width={ck.skeletonLine} />
      </div>
    </Who>
    <Stack aria-hidden>
      <Skeleton variant="text" width={ck.skeletonLine} />
      <Skeleton variant="rounded" height={ck.actionHeight} />
    </Stack>
    <Skeleton variant="rounded" height={ck.actionHeight} aria-hidden />
  </PanelBody>
)
