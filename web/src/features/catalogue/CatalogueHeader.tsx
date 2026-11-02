import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { PlusIcon } from 'src/components/icons/icons'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PaperButton } from 'src/components/PaperButton'

type CatalogueHeaderProps = {
  summary: string
  onNew: () => void
  save?: { disabled: boolean; saving: boolean; onSave: () => void }
}

// The page's title row: "Sporty a kurty" with the counts, "Nový sport" and, once there is a sport, "Uložit změny".
export const CatalogueHeader = ({ summary, onNew, save }: CatalogueHeaderProps) => {
  const { t } = useTranslation()
  const { reservations } = useCentreModules()
  return (
    <PageHeader>
      <TitleBlock>
        <Typography variant="h1">{t(reservations ? 'catalogue.title' : 'nav.activities')}</Typography>
        <Typography variant="caption" component="p">
          {summary}
        </Typography>
      </TitleBlock>
      <PaperButton size="small" startIcon={<PlusIcon />} onClick={onNew}>
        {t('catalogue.newActivity')}
      </PaperButton>
      {save && (
        <Button size="small" disabled={save.disabled} loading={save.saving} onClick={save.onSave}>
          {t('catalogue.save')}
        </Button>
      )}
    </PageHeader>
  )
}
