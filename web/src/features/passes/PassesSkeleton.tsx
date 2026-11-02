import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { StackCard } from 'src/components/StackCard'
import { usePassesTab } from 'src/components/wallet-tabs/usePassesTab'

import { EntryCodeSkeleton } from './EntryCodeSkeleton'
import { BetweenRow, Column, Columns, RowText } from './PassesView.styles'

const CARD_SKELETONS = 2
const ROW_SKELETONS = 2

// G-V5 loading: shaped like the page.
export const PassesSkeleton = () => {
  const { t } = useTranslation()
  const { vouchersOnly } = usePassesTab()
  return (
    <Columns role="status" aria-label={t(vouchersOnly ? 'passes.vouchersOnly.loading' : 'passes.loading')}>
      <Column aria-hidden>
        <EntryCodeSkeleton />
        {Array.from({ length: CARD_SKELETONS }, (_, index) => (
          <StackCard key={index}>
            <BetweenRow>
              <Skeleton variant="text" width="40%" />
              <Skeleton variant="text" width="25%" />
            </BetweenRow>
            <BetweenRow>
              <Skeleton variant="text" width="15%" />
              <Skeleton variant="text" width="15%" />
            </BetweenRow>
            <Skeleton variant="text" width="100%" />
          </StackCard>
        ))}
        <ListSurface>
          {Array.from({ length: ROW_SKELETONS }, (_, index) => (
            <ListRow key={index}>
              <RowText>
                <Skeleton variant="text" width="50%" />
                <Skeleton variant="text" width="35%" />
              </RowText>
              <Skeleton variant="text" width="15%" />
            </ListRow>
          ))}
        </ListSurface>
      </Column>
    </Columns>
  )
}
