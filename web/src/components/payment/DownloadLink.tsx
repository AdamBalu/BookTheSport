import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'

import { BusyLoader } from 'src/components/BusyLoader'
import { DownloadIcon } from 'src/components/icons/icons'
import { useBusyControl } from 'src/components/useBusyControl'

import { DocumentLink } from './TakePayment.styles'
import { useFileSave } from './useFileSave'

import type { ReactNode } from 'react'

type DownloadLinkProps = {
  path: string
  filename: string
  failedKey: (error: unknown) => string
  children: ReactNode
}

// A signed-in PDF as a link (mockup .py-dl): the rally loader stands in for the link while the file comes.
export const DownloadLink = ({ path, filename, failedKey, children }: DownloadLinkProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { saving, save } = useFileSave((error) => {
    enqueueSnackbar(t(failedKey(error)), { variant: 'error' })
  })
  const { showLoader, busyProps } = useBusyControl(saving, () => {
    void save(path, filename)
  })
  return (
    <DocumentLink {...busyProps}>
      <DownloadIcon fontSize="small" />
      {children}
      {showLoader && <BusyLoader size="buttonSmall" />}
    </DocumentLink>
  )
}
