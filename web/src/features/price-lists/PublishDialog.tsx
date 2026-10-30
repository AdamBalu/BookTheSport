import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AppDialog } from 'src/components/AppDialog'
import { addDays, formatLocalDate } from 'src/utils/localTime'

import { FieldStack } from './PriceListsView.styles'

import type { PriceListSummaryDto } from 'src/api/model'

type PublishDialogProps = {
  open: boolean
  name: string
  validFrom: string
  predecessor: PriceListSummaryDto | null
  publishing: boolean
  onConfirm: () => void
  onClose: () => void
}

// G6 "Zveřejnit ceník": from when the list applies, that existing bookings keep their price and, when it supersedes
// a list, how that one ends (closed the day before, or replaced whole when it had not started yet).
export const PublishDialog = ({
  open,
  name,
  validFrom,
  predecessor,
  publishing,
  onConfirm,
  onClose,
}: PublishDialogProps) => {
  const { t, i18n } = useTranslation()
  const date = (value: string) => formatLocalDate(value, i18n.language, true)
  const overlaps = predecessor !== null && (predecessor.validTo === null || predecessor.validTo >= validFrom)
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('priceLists.publishDialog.title', { name })}
      onSubmit={(event) => {
        event.preventDefault()
        onConfirm()
      }}
      submitLabel={t('priceLists.publishDialog.confirm')}
      submitting={publishing}
      closeDisabled={publishing}
    >
      <FieldStack>
        <Typography variant="body1">{t('priceLists.publishDialog.from', { date: date(validFrom) })}</Typography>
        {overlaps &&
          (predecessor.validFrom < validFrom ? (
            <Typography variant="body1">
              {t('priceLists.publishDialog.ends', { name: predecessor.name, date: date(addDays(validFrom, -1)) })}
            </Typography>
          ) : (
            <Typography variant="body1">
              {t('priceLists.publishDialog.replaces', { name: predecessor.name })}
            </Typography>
          ))}
      </FieldStack>
    </AppDialog>
  )
}
