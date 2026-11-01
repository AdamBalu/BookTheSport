import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { usePaymentGatewayPreviewLive } from 'src/api/endpoints/payment-gateway/payment-gateway'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { PaperButton } from 'src/components/PaperButton'

type GoLiveDialogProps = { open: boolean; onClose: () => void; onConfirm: () => void }

// G-P7 "Přepnout na ostrý provoz?": what the switch takes back, read from the switch itself (GET .../mode/preview), each
// time the dialog opens. One sentence with the counts; a figure that fails to load keeps the switch closed, says so, and
// can be asked again. Going live is one-way, so nothing here goes ahead on a guess.
export const GoLiveDialog = ({ open, onClose, onConfirm }: GoLiveDialogProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const preview = usePaymentGatewayPreviewLive({
    query: { enabled: open, gcTime: 0, staleTime: 0, retry: false, refetchOnWindowFocus: false },
  })
  // Only this opening's answer: what an earlier one read may have changed.
  const figures = preview.isFetching || preview.isError ? undefined : preview.data
  const waiting = useSkeletonHold(preview.isFetching)
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('company.gateway.goLiveDialog.title')}
      sheetOnPhone
      submitLabel={t('company.gateway.toLive')}
      submitting={false}
      submitDisabled={!figures}
      onSubmit={(event) => {
        event.preventDefault()
        onClose()
        onConfirm()
      }}
    >
      {preview.isError && !preview.isFetching && (
        <>
          <Typography color="error">{t('company.gateway.goLiveDialog.failed')}</Typography>
          <PaperButton
            loading={preview.isFetching}
            size="small"
            onClick={() => {
              void preview.refetch()
            }}
          >
            {t('common.action.reload')}
          </PaperButton>
        </>
      )}
      {waiting && (
        <LateSkeleton>
          <Skeleton variant="text" />
        </LateSkeleton>
      )}
      {figures && !waiting && (
        <Typography>
          {t('company.gateway.goLiveDialog.body', {
            bookings: figures.futureBookingCount,
            debts: figures.debtCount,
            credit: money(figures.creditMinor),
            holdings: figures.holdingCount,
          })}
        </Typography>
      )}
    </AppDialog>
  )
}
