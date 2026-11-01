import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from './Button'
import { Pager } from './DataTable.styles'

type ListPagerProps = {
  shown: number
  total: number
  hasMore: boolean
  loading: boolean
  onMore: () => void
}

// Mockup .row under a list: "Zobrazeno 50 z 120" and "Načíst další"; nothing at all when the list is whole.
export const ListPager = ({ shown, total, hasMore, loading, onMore }: ListPagerProps) => {
  const { t } = useTranslation()
  if (!hasMore) return null
  return (
    <Pager>
      <Typography variant="caption" component="p">
        {t('common.shownOf', { shown, total })}
      </Typography>
      <Button variant="text" size="small" loading={loading} onClick={onMore}>
        {t('common.loadMore')}
      </Button>
    </Pager>
  )
}
