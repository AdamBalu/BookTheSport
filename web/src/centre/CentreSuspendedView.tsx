import { useTranslation } from 'react-i18next'

import { CentreLogoMark } from 'src/components/CentreLogoMark'
import { StateView } from 'src/components/StateView'

import { useCentre } from './useCentre'

// screen-centre-suspended: the same page for staff and customers, in the centre's own look (PLT-2).
export const CentreSuspendedView = () => {
  const { t } = useTranslation()
  const centre = useCentre()
  return <StateView mark={<CentreLogoMark />} title={centre.name} message={t('boot.suspended')} />
}
