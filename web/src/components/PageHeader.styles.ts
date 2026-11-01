import { Skeleton } from '@mui/material'
import { styled } from '@mui/material/styles'

import { layout } from 'src/app/theme'

// The admin pages' title row: title and caption on the left, the page action on the right.
export const PageHeader = styled('div')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
}))

export const TitleBlock = styled('div')({ flex: 1, minWidth: 0 })

// A caption the data writes, in a skeleton: one line, on a phone the narrow column it wraps in beside the page action.
export const CaptionBone = styled(Skeleton, { shouldForwardProp: (prop) => prop !== 'phone' })<{ phone: number }>(
  ({ theme, phone }) => ({
    width: '40%',
    [theme.breakpoints.down('sm')]: { width: '100%', height: phone },
  }),
)
