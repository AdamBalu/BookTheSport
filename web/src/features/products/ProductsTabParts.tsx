import { useTranslation } from 'react-i18next'

import { Button } from 'src/components/Button'
import { AlertIcon, ChevronLeftIcon } from 'src/components/icons/icons'
import { Split } from 'src/components/SplitList.styles'
import { StateView } from 'src/components/StateView'

import { BackButton } from './ProductsView.styles'

import type { ReactNode } from 'react'

// G-V4 "Failed load".
export const TabLoadError = ({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) => {
  const { t } = useTranslation()
  return (
    <StateView
      inline
      tone="warning"
      icon={<AlertIcon />}
      title={t('products.loadError')}
      message={t('common.error.retryLater')}
      action={
        <Button size="small" loading={retrying} onClick={onRetry}>
          {t('products.retry')}
        </Button>
      }
    />
  )
}

type TabLayoutProps = { phone: boolean; list: ReactNode; editor: ReactNode; backLabel: string; onBack: () => void }

// The tab's list beside the selected row's editor; on a phone they are two views, with the way back to the list (DV2).
export const TabLayout = ({ phone, list, editor, backLabel, onBack }: TabLayoutProps) => {
  if (!editor) return list
  if (!phone)
    return (
      <Split>
        {list}
        {editor}
      </Split>
    )
  return (
    <>
      <BackButton variant="text" size="small" startIcon={<ChevronLeftIcon />} onClick={onBack}>
        {backLabel}
      </BackButton>
      {editor}
    </>
  )
}
