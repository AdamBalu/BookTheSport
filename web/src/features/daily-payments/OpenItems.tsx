import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Skeleton } from '@mui/material'

import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { ListPager } from 'src/components/ListPager'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { TakePaymentDialog } from 'src/components/payment/TakePaymentDialog'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { distinctPaged } from 'src/utils/paging'

import { useMoneyRefresh, useOpenItems } from './dailyPayments.queries'
import { ColumnStack, ItemLines, MutedLine } from './DailyPayments.styles'
import { OpenItemCards, OpenItemTable } from './OpenItemRows'
import { WriteOffDialog } from './WriteOffDialog'

import type { OpenItemDto } from 'src/api/model'

const OpenSkeleton = () => (
  <ListSurface aria-busy="true">
    {['a', 'b', 'c'].map((row) => (
      <ListRow key={row} aria-hidden>
        <ItemLines>
          <Skeleton variant="text" width="60%" />
          <Skeleton variant="text" width="80%" />
        </ItemLines>
      </ListRow>
    ))}
  </ListSurface>
)

// G-P5 "Nezaplaceno": oldest first. "Přijmout" opens the payment dialog by order, "Odepsat" is the centre admin's.
const OpenItemsContent = ({ open }: { open: ReturnType<typeof useOpenItems> }) => {
  const { t } = useTranslation()
  const sheet = useSheetLayout()
  const staff = useMe().data?.staff
  const refresh = useMoneyRefresh()
  const [taking, setTaking] = useState<string | null>(null)
  const [writingOff, setWritingOff] = useState<OpenItemDto | null>(null)
  if (open.isError && !open.data) return <WarnNote>{t('dailyPayments.loadFailed')}</WarnNote>
  if (!open.data) return null
  const items = distinctPaged(
    open.data.pages.map((page) => page.data),
    ({ duePartId, bookingId }) => `${duePartId}|${bookingId ?? ''}`,
  )
  const actions = {
    items,
    canWriteOff: !!staff && hasStaffRole(staff.role, 'centre_admin'),
    onTake: ({ orderId }: OpenItemDto) => {
      setTaking(orderId)
    },
    onWriteOff: setWritingOff,
  }
  const list = sheet ? <OpenItemCards {...actions} /> : <OpenItemTable {...actions} />
  return (
    <ColumnStack>
      {items.length === 0 ? <MutedLine>{t('dailyPayments.open.empty')}</MutedLine> : list}
      <ListPager
        shown={items.length}
        total={open.data.pages[0]?.total ?? 0}
        hasMore={open.hasNextPage}
        loading={open.isFetchingNextPage}
        onMore={() => {
          void open.fetchNextPage()
        }}
      />
      <TakePaymentDialog
        query={taking === null ? null : { orderId: taking }}
        onClose={() => {
          setTaking(null)
        }}
        onPaid={refresh}
      />
      <WriteOffDialog
        item={writingOff}
        onClose={() => {
          setWritingOff(null)
        }}
      />
    </ColumnStack>
  )
}

export const OpenItems = () => {
  const open = useOpenItems()
  return (
    <LoadSwap loading={open.isPending} skeleton={<OpenSkeleton />}>
      <OpenItemsContent open={open} />
    </LoadSwap>
  )
}
