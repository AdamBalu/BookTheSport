import { useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { useReceptionPassesAdjust } from 'src/api/endpoints/holdings/holdings'
import { PassAdjustReason } from 'src/api/model'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { MoneyLine } from 'src/components/booking-fees/FeeDialogParts.styles'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { Stepper } from 'src/components/Stepper'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { useOpenKey } from 'src/components/useOpenKey'
import { errorMessageKey } from 'src/utils/apiError'

import { adjustPassSchema, type AdjustPassValues } from './adjustPass.schema'
import { useHoldingsRefresh } from './useHoldingsRefresh'

import type { HoldingPassDto } from 'src/api/model'

type AdjustPassDialogProps = {
  customerId: string
  customerName: string
  pass: HoldingPassDto | null
  onClose: () => void
}

type BodyProps = Omit<AdjustPassDialogProps, 'pass'> & { open: boolean; pass: HoldingPassDto }

const Body = ({ open, customerId, customerName, pass, onClose }: BodyProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useHoldingsRefresh(customerId)
  const adjust = useReceptionPassesAdjust()
  const beat = useConfirmBeat()
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [delta, setDelta] = useState(0)
  const form = useForm<AdjustPassValues>({
    resolver: zodResolver(adjustPassSchema),
    defaultValues: { allowanceId: pass.allowances[0]?.id ?? '', reason: null },
  })
  const allowanceId = useWatch({ control: form.control, name: 'allowanceId' })
  const allowance = pass.allowances.find(({ id }) => id === allowanceId)
  const remaining = allowance?.remaining ?? 0
  const granted = allowance?.usesGranted ?? 0
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('holdings.adjust.title')}
      titleNote={
        <Typography variant="caption" component="span">
          {customerName}
        </Typography>
      }
      onSubmit={(event) => {
        void form.handleSubmit(({ allowanceId: chosen, reason }) => {
          if (reason === null || delta === 0) return
          adjust.mutate(
            { passId: pass.id, data: { allowanceId: chosen, delta, reason, clientRequestId } },
            {
              onSuccess: () => {
                beat.play(() => {
                  refresh()
                  onClose()
                })
              },
              onError: (error) => {
                enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
                refresh()
              },
            },
          )
        })(event)
      }}
      submitLabel={t('holdings.adjust.title')}
      doneLabel={t('holdings.adjust.done')}
      done={beat.done}
      submitting={adjust.isPending}
      submitDisabled={delta === 0}
      closeDisabled={adjust.isPending || beat.done}
      width={mockupTokens.receptionCalendar.dialogWidth}
      sheetOnPhone
    >
      <FormSelectField
        control={form.control}
        name="allowanceId"
        label={t('holdings.adjust.service')}
        onSurface
        options={pass.allowances.map(({ id, activityName }) => ({ value: id, label: activityName }))}
        onChange={() => {
          setDelta(0)
        }}
      />
      <FieldFrame label={t('holdings.adjust.change')}>
        <Stepper
          value={delta}
          min={-remaining}
          max={granted - remaining}
          onChange={setDelta}
          label={t('holdings.adjust.change')}
          fewerLabel={t('holdings.adjust.fewer')}
          moreLabel={t('holdings.adjust.more')}
        >
          <Typography variant="h2" component="span" className="tnum">
            {delta > 0 ? `+${String(delta)}` : delta < 0 ? `−${String(-delta)}` : '0'}
          </Typography>
        </Stepper>
      </FieldFrame>
      <MoneyLine>
        <Typography variant="subtitle1" component="span">
          {t('holdings.adjust.after')}
        </Typography>
        <Typography variant="subtitle1" component="span" className="tnum">
          {t('holdings.remainingOf', { remaining: remaining + delta, granted })}
        </Typography>
      </MoneyLine>
      <FormSelectField
        control={form.control}
        name="reason"
        label={t('holdings.adjust.reason')}
        onSurface
        options={Object.values(PassAdjustReason).map((value) => ({
          value,
          label: t(`holdings.adjust.reasons.${value}`),
        }))}
      />
    </AppDialog>
  )
}

// G-V9, a centre admin's: one service, a change either way up to what was granted, a reason. "Zbude" reads the server's
// figures with the step on top.
export const AdjustPassDialog = ({ pass, ...props }: AdjustPassDialogProps) => {
  const open = pass !== null
  const shown = useLastNonNull(pass)
  const opens = useOpenKey(open)
  if (shown === null) return null
  return <Body key={opens} {...props} open={open} pass={shown} />
}
