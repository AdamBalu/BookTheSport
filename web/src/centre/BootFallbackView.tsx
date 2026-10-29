import { useTranslation } from 'react-i18next'

import { ErrorView } from 'src/components/ErrorView'

import { CentreNotFoundView } from './CentreNotFoundView'

import type { CentreContextResult } from './centreContext'

export const BootFallbackView = ({ kind }: { kind: Exclude<CentreContextResult['kind'], 'ok'> }) => {
  const { t } = useTranslation()
  if (kind === 'notFound') return <CentreNotFoundView />
  if (kind === 'unavailable') return <ErrorView message={t('centre.loadError')} />
  return <ErrorView />
}
