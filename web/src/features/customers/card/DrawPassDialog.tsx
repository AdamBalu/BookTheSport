import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useReceptionPassesDraw } from 'src/api/endpoints/holdings/holdings'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { CaptionError } from 'src/components/CaptionError'
import { AmountField } from 'src/components/payment/AmountField'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { useOpenKey } from 'src/components/useOpenKey'
import { errorMessageKey } from 'src/utils/apiError'

import { useHoldingsRefresh } from './useHoldingsRefresh'

import type { HoldingAllowanceDto, HoldingPassDto } from 'src/api/model'

type DrawTarget = { pass: HoldingPassDto; allowance: HoldingAllowanceDto }

type DrawPassDialogProps = {
  customerId: string
  customerName: string
  target: DrawTarget | null
  onClose: () => void
}

type BodyProps = Omit<DrawPassDialogProps, 'target'> & { open: boolean; shown: DrawTarget }

const Body = ({ open, customerId, customerName, shown: { pass, allowance }, onClose }: BodyProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useHoldingsRefresh(customerId)
  const draw = useReceptionPassesDraw()
  const beat = useConfirmBeat()
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [text, setText] = useState('1')
  const uses = Number(text)
  const above = uses > allowance.remaining
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('holdings.draw.title')}
      titleNote={
        <Typography variant="caption" component="span">
          {customerName}
        </Typography>
      }
      onSubmit={(event) => {
        event.preventDefault()
        if (uses < 1 || above) return
        draw.mutate(
          { passId: pass.id, data: { allowanceId: allowance.id, uses, clientRequestId } },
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
      }}
      submitLabel={t('holdings.draw.submit', { count: uses })}
      doneLabel={t('holdings.draw.done')}
      done={beat.done}
      submitting={draw.isPending}
      submitDisabled={uses < 1 || above}
      closeDisabled={draw.isPending || beat.done}
      width={mockupTokens.receptionCalendar.dialogWidth}
      sheetOnPhone
    >
      <Typography variant="body1" className="tnum">
        {t('holdings.draw.line', {
          name: pass.name,
          service: allowance.activityName,
          remaining: allowance.remaining,
          granted: allowance.usesGranted,
        })}
      </Typography>
      <AmountField
        label={t('holdings.draw.count')}
        value={text}
        unit={t('holdings.draw.unit')}
        kind="whole"
        invalid={above}
        onChange={setText}
      />
      {above && <CaptionError>{t('holdings.draw.above', { count: allowance.remaining })}</CaptionError>}
    </AppDialog>
  )
}

// G-V9: a service that cannot be booked, drawn at the desk. It asks once; an admin undoes it with "Upravit vstupy".
export const DrawPassDialog = ({ target, ...props }: DrawPassDialogProps) => {
  const open = target !== null
  const shown = useLastNonNull(target)
  const opens = useOpenKey(open)
  if (shown === null) return null
  return <Body key={opens} {...props} open={open} shown={shown} />
}
