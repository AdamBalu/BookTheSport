import { useTranslation } from 'react-i18next'
import { CircularProgress } from '@mui/material'

import { FullPageCenter, ShellCenter } from './FullPageCenter'
import { useInShell } from './inShellContext'
import { useLoaderVisibility } from './useLoaderVisibility'

import type { ReactNode } from 'react'

type FullPageSpinnerProps = { loading?: boolean; children?: ReactNode }

export const FullPageSpinner = ({ loading = true, children }: FullPageSpinnerProps) => {
  const { t } = useTranslation()
  const { showLoader, showContent } = useLoaderVisibility(loading)
  const Frame = useInShell() ? ShellCenter : FullPageCenter
  if (showContent) return <>{children}</>
  return <Frame>{showLoader && <CircularProgress aria-label={t('common.loading')} />}</Frame>
}
