import { useTranslation } from 'react-i18next'
import { CircularProgress } from '@mui/material'

import { FullPageCenter } from './FullPageCenter'
import { useLoaderVisibility } from './useLoaderVisibility'

import type { ReactNode } from 'react'

type FullPageSpinnerProps = { loading?: boolean; children?: ReactNode }

export const FullPageSpinner = ({ loading = true, children }: FullPageSpinnerProps) => {
  const { t } = useTranslation()
  const { showLoader, showContent } = useLoaderVisibility(loading)
  if (showContent) return <>{children}</>
  return <FullPageCenter>{showLoader && <CircularProgress aria-label={t('common.loading')} />}</FullPageCenter>
}
