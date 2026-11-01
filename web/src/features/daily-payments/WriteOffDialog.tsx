import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { useDuePartsWriteOff } from 'src/api/endpoints/payments/payments'
import { WriteOffReason } from 'src/api/model'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { MoneyLine, StrikeCard } from 'src/components/booking-fees/FeeDialogParts.styles'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { errorMessageKey } from 'src/utils/apiError'

import { useMoneyRefresh } from './dailyPayments.queries'
import { useOpenItemText } from './useOpenItemText'
import { writeOffSchema, type WriteOffValues } from './writeOff.schema'

import type { OpenItemDto } from 'src/api/model'

type WriteOffDialogProps = { item: OpenItemDto | null; onClose: () => void }

// G-P5: the centre admin writes off what is outstanding of an item, whole. A reason code and nothing else: the event and
// the audit entry are append-only, so no free text could be kept.
export const WriteOffDialog = ({ item, onClose }: WriteOffDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const money = useMoney()
  const textOf = useOpenItemText()
  const refresh = useMoneyRefresh()
  const beat = useConfirmBeat()
  const shown = useLastNonNull(item)
  const write = useDuePartsWriteOff()
  const { control, handleSubmit, reset } = useForm<WriteOffValues>({
    resolver: zodResolver(writeOffSchema),
    defaultValues: { reason: 'bad_debt' },
  })
  if (!shown) return null
  const text = textOf(shown)
  const leave = () => {
    reset()
    onClose()
  }
  return (
    <AppDialog
      open={item !== null}
      onClose={leave}
      title={t('dailyPayments.writeOff.title')}
      sheetOnPhone
      danger
      onSubmit={(event) => {
        void handleSubmit(({ reason }) => {
          write.mutate(
            { duePartId: shown.duePartId, data: { reason } },
            {
              onSuccess: () => {
                refresh()
                beat.play(leave)
              },
              onError: (error) => {
                refresh()
                enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
              },
            },
          )
        })(event)
      }}
      submitLabel={t('dailyPayments.writeOff.submit', { amount: money(shown.outstandingMinor) })}
      submitting={write.isPending}
      doneLabel={t('dailyPayments.writeOff.done')}
      done={beat.done}
    >
      <StrikeCard>
        <Typography variant="subtitle1" component="p">
          {text.label}
        </Typography>
        <Typography variant="caption" component="p" className="tnum">
          {t('dailyPayments.writeOff.who', { customer: text.customer, date: text.due })}
        </Typography>
      </StrikeCard>
      <MoneyLine>
        <Typography variant="subtitle1" component="span">
          {t('dailyPayments.writeOff.amount')}
        </Typography>
        <Typography variant="h2" component="span" className="tnum">
          {money(shown.outstandingMinor)}
        </Typography>
      </MoneyLine>
      <FormSelectField
        control={control}
        name="reason"
        label={t('dailyPayments.writeOff.reason')}
        onSurface
        options={Object.values(WriteOffReason).map((value) => ({
          value,
          label: t(`dailyPayments.writeOff.reasons.${value}`),
        }))}
      />
    </AppDialog>
  )
}
