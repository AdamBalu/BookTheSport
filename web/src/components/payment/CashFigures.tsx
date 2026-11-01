import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { MoneyLine } from 'src/components/booking-fees/FeeDialogParts.styles'

import type { DeskPaymentPreviewTenderDto } from 'src/api/model'

// "Vrátit" and any rounding are the preview's, never worked out here (XC-8).
export const CashFigures = ({ row }: { row: DeskPaymentPreviewTenderDto | null }) => {
  const { t } = useTranslation()
  const money = useMoney()
  if (row === null) return null
  const signed = `${row.roundingMinor < 0 ? '−' : '+'}${money(Math.abs(row.roundingMinor))}`
  return (
    <>
      {row.changeMinor !== null && (
        <MoneyLine>
          <Typography variant="subtitle1" component="span">
            {t('takePayment.change')}
          </Typography>
          <Typography variant="figure" className="tnum">
            {money(row.changeMinor)}
          </Typography>
        </MoneyLine>
      )}
      {row.roundingMinor !== 0 && (
        <Typography variant="caption" component="p">
          {t('takePayment.rounded', { amount: signed })}
        </Typography>
      )}
    </>
  )
}
