import { Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

import { SkeletonIcon, SkeletonTile, Tiles, TileText } from './ActivityCards.styles'

const { publicHome } = mockupTokens

// The sport tiles breathing in their own size (mockup H11), so nothing shifts when they arrive.
export const ActivityTilesSkeleton = ({ label }: { label?: string }) => (
  <Tiles {...(label && { role: 'status', 'aria-busy': true, 'aria-label': label })}>
    {Array.from({ length: publicHome.skeletonTiles }, (_, index) => (
      <SkeletonTile key={index}>
        <SkeletonIcon>
          <Skeleton variant="rounded" width="100%" height="100%" />
        </SkeletonIcon>
        <TileText>
          <Typography variant="subtitle1" component="div">
            <Skeleton variant="text" width="55%" />
          </Typography>
          <Typography variant="caption" component="div">
            <Skeleton variant="text" width="80%" />
          </Typography>
        </TileText>
      </SkeletonTile>
    ))}
  </Tiles>
)
