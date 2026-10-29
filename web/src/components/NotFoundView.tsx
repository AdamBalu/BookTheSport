import { useTranslation } from 'react-i18next'

import { SearchIcon } from './icons/icons'
import { StateView } from './StateView'

export const NotFoundView = () => {
  const { t } = useTranslation()
  return (
    <StateView
      tone="accent"
      icon={<SearchIcon />}
      title={t('common.notFound.title')}
      message={t('common.notFound.body')}
    />
  )
}
