import { useReducer } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { Typography } from '@mui/material'

import { MY_PAYMENTS_ROUTE } from 'src/app/routes'
import { useAuthActions } from 'src/auth/useAuthActions'
import { IDLE } from 'src/components/fieldSave/fieldSave'
import { FieldSaveStatus } from 'src/components/fieldSave/FieldSaveStatus'
import { CashIcon, ChevronRightIcon, DownloadIcon, LogoutIcon } from 'src/components/icons/icons'
import { ListRowButton, ListRowLink, ListSurface } from 'src/components/ListSurface.styles'
import { useLastNonNull } from 'src/components/useLastNonNull'

import { type DeleteScope, deleteScopeOf, withDeleteScope } from './deleteAccount'
import { DeleteAccountDialog } from './DeleteAccountDialog'
import { DangerRowButton, RowStatus } from './MyDataSection.styles'
import { Group, Grow } from './ProfileView.styles'
import { useMyDataDownload } from './useMyDataDownload'

const SAVING = { state: 'saving' } as const

// screen-account-profile "Moje data" (G-D2, G-P6): the payments, the copy, the sign-out and the two deletions.
export const MyDataSection = () => {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const { download, downloading } = useMyDataDownload()
  const [params, setParams] = useSearchParams()
  const scope = deleteScopeOf(params)
  const lastScope = useLastNonNull(scope)
  // A new dialog per opening, so it reads a fresh preview and starts with no earlier failure.
  const [opening, nextOpening] = useReducer((count: number) => count + 1, 0)

  const show = (next: DeleteScope | null) => {
    setParams((current) => withDeleteScope(current, next), { replace: true })
  }
  const open = (next: DeleteScope) => {
    nextOpening()
    show(next)
  }

  return (
    <Group>
      <Typography variant="subtitle1" component="h2">
        {t('account.profile.myData')}
      </Typography>
      <ListSurface>
        <ListRowLink to={MY_PAYMENTS_ROUTE}>
          <CashIcon />
          <Grow>{t('account.payments.title')}</Grow>
          <ChevronRightIcon />
        </ListRowLink>
        <ListRowButton aria-busy={downloading} onClick={() => void download()}>
          <DownloadIcon />
          <Grow>{t('account.data.download')}</Grow>
          <RowStatus>
            <FieldSaveStatus status={downloading ? SAVING : IDLE} insideButton />
          </RowStatus>
        </ListRowButton>
        <ListRowButton onClick={() => void signOut()}>
          <LogoutIcon />
          {t('account.profile.signOut')}
        </ListRowButton>
        <DangerRowButton
          onClick={() => {
            open('centre')
          }}
        >
          {t('account.data.deleteCentre')}
        </DangerRowButton>
        <DangerRowButton
          onClick={() => {
            open('everywhere')
          }}
        >
          {t('account.data.deleteEverywhere')}
        </DangerRowButton>
      </ListSurface>
      <Typography variant="caption" component="p">
        {t('account.data.caption')}
      </Typography>
      {lastScope && (
        <DeleteAccountDialog
          key={opening}
          opening={opening}
          scope={lastScope}
          open={scope !== null}
          onClose={() => {
            show(null)
          }}
        />
      )}
    </Group>
  )
}
