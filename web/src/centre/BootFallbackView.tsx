import { useTranslation } from 'react-i18next'

import { ErrorView } from 'src/components/ErrorView'

import { CentreNotFoundView } from './CentreNotFoundView'
import { CentreSuspendedView } from './CentreSuspendedView'
import { CurrentCentreContext } from './useCentre'

import type { BootContext } from './boot'

export const BootFallbackView = ({ context }: { context: Exclude<BootContext, { kind: 'ok' }> }) => {
  const { t } = useTranslation()
  if (context.kind === 'suspended')
    return (
      <CurrentCentreContext value={context.centre}>
        <CentreSuspendedView />
      </CurrentCentreContext>
    )
  if (context.kind === 'notFound') return <CentreNotFoundView />
  if (context.kind === 'unavailable') return <ErrorView title={t('centre.loadError')} />
  return <ErrorView />
}
