import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'

import { EditorSkeleton } from './EditorSkeleton'

// The page's shape while the sports, courts and groups load: title row, the sport dropdown, the list editor.
export const PriceListsSkeleton = () => (
  <>
    <PageHeader>
      <TitleBlock>
        <Skeleton variant="text" width="30%" height={tokens.type.pageTitle.size * 1.5} />
        <Skeleton variant="text" width="20%" />
      </TitleBlock>
    </PageHeader>
    <Skeleton variant="rounded" width="100%" height={mockupTokens.space.controlHeight} />
    <EditorSkeleton />
  </>
)
