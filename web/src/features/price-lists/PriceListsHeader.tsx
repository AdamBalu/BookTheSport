import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'

type PriceListsHeaderProps = { publish?: { disabled: boolean; pending: boolean; onPublish: () => void } }

// The page's title row: "Ceníky", "Ceny jsou včetně DPH" and, once a list is open, "Zveřejnit změny" (D8: disabled
// when nothing can be published).
export const PriceListsHeader = ({ publish }: PriceListsHeaderProps) => {
  const { t } = useTranslation()
  return (
    <PageHeader>
      <TitleBlock>
        <Typography variant="h1">{t('priceLists.title')}</Typography>
        <Typography variant="caption" component="p">
          {t('priceLists.caption')}
        </Typography>
      </TitleBlock>
      {publish && (
        <Button size="small" disabled={publish.disabled} loading={publish.pending} onClick={publish.onPublish}>
          {t('priceLists.publish')}
        </Button>
      )}
    </PageHeader>
  )
}
