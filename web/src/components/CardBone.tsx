import { Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { StackCard } from 'src/components/StackCard'

// A card's height while its fields load: [from the `sm` breakpoint on, on a phone, from `xl` on where its text wraps less].
type CardBoneSize = readonly [number, number, number?]

const Frame = styled(StackCard, { shouldForwardProp: (prop) => prop !== 'size' })<{ size: CardBoneSize }>(
  ({ theme, size }) => ({
    minHeight: size[0],
    [theme.breakpoints.down('sm')]: { minHeight: size[1] },
    [theme.breakpoints.up('xl')]: { minHeight: size[2] ?? size[0] },
  }),
)

const Fill = styled(Skeleton)({ flex: 1, height: 'auto' })

// A settings card holding many kinds of field, in a skeleton: its usual height, its title and one block, so what sits
// under it stays where it will be.
export const CardBone = ({ size }: { size: CardBoneSize }) => (
  <Frame size={size} aria-hidden>
    <Skeleton variant="text" width="35%" />
    <Fill variant="rounded" />
  </Frame>
)
