import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { GiftIcon } from 'src/components/icons/icons'
import { VoucherPrintButton } from 'src/components/product-sale/VoucherPrintButton'
import { StatusBadge } from 'src/components/StatusBadge'

import { HoldingMenu } from './HoldingMenu'
import { HoldingFigure, HoldingItem, HoldingText, RowTextAction } from './Holdings.styles'
import { useCardCopy } from './useCardCopy'

import type { HoldingDialog } from './holdingDialog'
import type { HoldingVoucherDto } from 'src/api/model'

type HoldingVoucherRowProps = { voucher: HoldingVoucherDto; onDialog: (dialog: HoldingDialog) => void }

// G-V9: a voucher this customer bought. Its print button once its PDF exists, "Připravuje se" until then; one brought
// from an old system has none. With Poukazy off it still says what is left, and nothing here would be answered.
export const HoldingVoucherRow = ({ voucher, onDialog }: HoldingVoucherRowProps) => {
  const { t, date, join, money } = useCardCopy()
  const { vouchers: moduleOn } = useCentreModules()
  const code = voucher.last4 === null ? null : t('holdings.voucherLast4', { last4: voucher.last4 })
  const until = voucher.validUntil === null ? null : t('holdings.until', { date: date(voucher.validUntil) })
  if (voucher.state === 'preparing')
    return (
      <HoldingItem>
        <GiftIcon />
        <HoldingText>
          <div>
            <Typography variant="subtitle1">{voucher.name}</Typography>
            <Typography variant="caption" component="p" className="tnum">
              {join(code, until)}
            </Typography>
          </div>
        </HoldingText>
        <StatusBadge tone="neutral">{t('holdings.preparing')}</StatusBadge>
      </HoldingItem>
    )
  return (
    <HoldingItem>
      <GiftIcon />
      <HoldingText>
        <div>
          <Typography variant="subtitle1">{voucher.name}</Typography>
          <Typography variant="caption" component="p" className="tnum">
            {join(code, until)}
          </Typography>
          {moduleOn && voucher.hasPdf && (
            <RowTextAction>
              <VoucherPrintButton voucherId={voucher.id} last4={voucher.last4} />
            </RowTextAction>
          )}
        </div>
      </HoldingText>
      <HoldingFigure>{t('holdings.voucherLeft', { amount: money(voucher.remainingMinor) })}</HoldingFigure>
      {moduleOn && (
        <HoldingMenu
          name={voucher.name}
          onVoid={() => {
            onDialog({ kind: 'void', target: { kind: 'voucher', id: voucher.id, line: join(voucher.name, code) } })
          }}
        />
      )}
    </HoldingItem>
  )
}
