import { useTranslation } from 'react-i18next'

import { SearchIcon } from './icons/icons'
import { StateView } from './StateView'

import type { ReactNode } from 'react'

export const NotFoundView = ({ action }: { action?: ReactNode }) => {
  const { t } = useTranslation()
  return (
    <StateView
      tone="accent"
      icon={<SearchIcon />}
      title={t('common.notFound.title')}
      message={t('common.notFound.body')}
      action={action}
    />
  )
}
