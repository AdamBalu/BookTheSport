import { useTranslation } from 'react-i18next'

import { SearchIcon } from 'src/components/icons/icons'
import { StateView } from 'src/components/StateView'

export const CentreNotFoundView = () => {
  const { t } = useTranslation()
  return (
    <StateView
      tone="accent"
      icon={<SearchIcon />}
      title={t('centre.notFound.title')}
      message={t('centre.notFound.body')}
    />
  )
}
