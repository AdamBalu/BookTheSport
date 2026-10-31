import { Trans, useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { useLastNonNull } from 'src/components/useLastNonNull'

export type Shortening = { months: number; affected: number }

type ShortenRetentionDialogProps = {
  shortening: Shortening | null
  pending: boolean
  done: boolean
  onConfirm: () => void
  onClose: () => void
}

// G-D4: a shorter period with people to anonymise asks first, because whoever crosses it cannot come back (§2.6).
export const ShortenRetentionDialog = ({
  shortening,
  pending,
  done,
  onConfirm,
  onClose,
}: ShortenRetentionDialogProps) => {
  const { t } = useTranslation()
  const shown = useLastNonNull(shortening)
  return (
    <AppDialog
      open={shortening !== null}
      onClose={onClose}
      title={t('customers.retention.shortenTitle', {
        period: t(`customers.retention.period.${String(shown?.months)}`),
      })}
      onSubmit={(event) => {
        event.preventDefault()
        onConfirm()
      }}
      submitLabel={t('customers.retention.shortenConfirm')}
      doneLabel={t('customers.retention.shortenDone')}
      done={done}
      submitting={pending}
      closeDisabled={pending || done}
      width={mockupTokens.customersList.confirmDialogWidth}
      danger
    >
      <Typography variant="body1">
        <Trans
          i18nKey="customers.retention.shortenBody"
          count={shown?.affected ?? 0}
          components={{ b: <b className="tnum" /> }}
        />
      </Typography>
    </AppDialog>
  )
}
