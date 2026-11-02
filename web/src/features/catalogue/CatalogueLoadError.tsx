import { useTranslation } from 'react-i18next'

import { useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { AlertIcon } from 'src/components/icons/icons'
import { StateView } from 'src/components/StateView'

// The catalogue's failed read, with the way to read it again.
export const CatalogueLoadError = ({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) => {
  const { t } = useTranslation()
  const { reservations } = useCentreModules()
  return (
    <StateView
      inline
      tone="warning"
      icon={<AlertIcon />}
      title={t(reservations ? 'catalogue.loadError' : 'catalogue.sportsOnly.loadError')}
      message={t('common.error.retryLater')}
      action={
        <Button loading={retrying} onClick={onRetry}>
          {t('common.action.reload')}
        </Button>
      }
    />
  )
}
