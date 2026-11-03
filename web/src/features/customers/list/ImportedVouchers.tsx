import { useState } from 'react'
import { Typography } from '@mui/material'
import { keepPreviousData } from '@tanstack/react-query'

import { useReceptionHoldingsGetImportedVouchers } from 'src/api/endpoints/holdings/holdings'
import { useMe } from 'src/auth/useMe'
import { useCentreModules } from 'src/centre/useCentre'
import { ArchivedTail } from 'src/components/ArchivedTail'
import { SearchInput } from 'src/components/customer-search/CustomerSearchField.styles'
import { GiftIcon } from 'src/components/icons/icons'
import { ListRow } from 'src/components/ListSurface.styles'
import { NumberedPager } from 'src/components/NumberedPager'
import { mayRefund } from 'src/components/payment/mayRefund'

import { HoldingMenu } from '../card/HoldingMenu'
import { HoldingFigure, HoldingItem, HoldingText } from '../card/Holdings.styles'
import { useCardCopy } from '../card/useCardCopy'
import { VoidHoldingDialog } from '../card/VoidHoldingDialog'
import { FieldBox } from './CustomersListView.styles'

import type { VoidTarget } from '../card/holdingDialog'

const PAGE_SIZE = 20
const LAST4_LENGTH = 4

// G-V15: a voucher from the old system names nobody (passes design §9.5), so no customer's card lists it. It stays under
// the customers, behind one line, for who may end it: a leaked code, or an open-ended one that keeps Poukazy on. Nothing
// to show, no line.
export const ImportedVouchers = () => {
  const { t, date, join, money } = useCardCopy()
  const { vouchers: moduleOn } = useCentreModules()
  const staff = useMe().data?.staff
  const enabled = moduleOn && mayRefund(staff)
  const [typed, setTyped] = useState('')
  const [pageNumber, setPageNumber] = useState(0)
  const [target, setTarget] = useState<VoidTarget | null>(null)
  const last4 = typed.length === LAST4_LENGTH ? typed : undefined
  const whole = useReceptionHoldingsGetImportedVouchers({ pageSize: 1 }, { query: { enabled, retry: false } })
  const rows = useReceptionHoldingsGetImportedVouchers(
    { pageSize: PAGE_SIZE, pageNumber, ...(last4 === undefined ? {} : { last4 }) },
    { query: { enabled, retry: false, placeholderData: keepPreviousData } },
  )
  const count = whole.data?.total ?? 0
  return (
    <>
      <ArchivedTail count={count} label={t('customersList.importedVouchers.title', { count })}>
        <ListRow>
          <FieldBox>
            <SearchInput
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value.trim().slice(0, LAST4_LENGTH))
                setPageNumber(0)
              }}
              placeholder={t('customersList.importedVouchers.last4')}
              inputProps={{ autoComplete: 'off', 'aria-label': t('customersList.importedVouchers.last4') }}
            />
          </FieldBox>
        </ListRow>
        {rows.data?.total === 0 && (
          <ListRow>
            <Typography variant="caption">{t('customersList.importedVouchers.none')}</Typography>
          </ListRow>
        )}
        {rows.data?.data.map((voucher) => {
          const code = voucher.last4 === null ? null : t('holdings.voucherLast4', { last4: voucher.last4 })
          const until = voucher.validUntil === null ? null : t('holdings.until', { date: date(voucher.validUntil) })
          return (
            <HoldingItem key={voucher.id}>
              <GiftIcon />
              <HoldingText>
                <div>
                  <Typography variant="subtitle1">{voucher.name}</Typography>
                  <Typography variant="caption" component="p" className="tnum">
                    {join(code, until)}
                  </Typography>
                </div>
              </HoldingText>
              <HoldingFigure>{t('holdings.voucherLeft', { amount: money(voucher.remainingMinor) })}</HoldingFigure>
              <HoldingMenu
                name={voucher.name}
                imported
                onVoid={() => {
                  setTarget({
                    kind: 'voucher',
                    id: voucher.id,
                    line: join(voucher.name, code),
                    imported: true,
                  })
                }}
              />
            </HoldingItem>
          )
        })}
        {rows.data !== undefined && rows.data.pageCount > 1 && (
          <NumberedPager
            pageNumber={pageNumber}
            pageCount={rows.data.pageCount}
            pageSize={PAGE_SIZE}
            total={rows.data.total}
            onPage={setPageNumber}
          />
        )}
      </ArchivedTail>
      <VoidHoldingDialog
        customerId={null}
        target={target}
        onClose={() => {
          setTarget(null)
        }}
      />
    </>
  )
}
