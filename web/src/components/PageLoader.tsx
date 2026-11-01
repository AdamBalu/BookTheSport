import { useTranslation } from 'react-i18next'
import { styled } from '@mui/material/styles'

import { FullPageCenter, ShellCenter } from './FullPageCenter'
import { useInShell } from './inShellContext'
import { Loader } from './motion/Loader'
import { useLoaderVisibility } from './useLoaderVisibility'

import type { ReactNode } from 'react'

const Status = styled('div')(({ theme }) => ({ color: theme.vars.palette.accentInk }))

type PageLoaderProps = { loading?: boolean; children?: ReactNode }

export const PageLoader = ({ loading = true, children }: PageLoaderProps) => {
  const { t } = useTranslation()
  const { showLoader, showContent } = useLoaderVisibility(loading)
  const Frame = useInShell() ? ShellCenter : FullPageCenter
  if (showContent) return <>{children}</>
  return (
    <Frame>
      {showLoader && (
        <Status role="status" aria-label={t('common.loading')}>
          <Loader />
        </Status>
      )}
    </Frame>
  )
}
