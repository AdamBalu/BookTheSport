import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { WarnNote } from 'src/components/booking-fees/FeeDialogParts'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { CashIcon } from 'src/components/icons/icons'
import { ListPager } from 'src/components/ListPager'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { distinctPaged } from 'src/utils/paging'

import { Columns, ColumnStack } from './DailyPayments.styles'
import { DailyCards, DailyTable } from './DailyRows'
import { DailySkeleton } from './DailySkeleton'
import { DailySummary } from './DailySummary'
import { PaymentDrawer } from './PaymentDrawer'

import type { useDailyDay } from './dailyPayments.queries'
import type { DailyRowDto } from 'src/api/model'

// The tab's states: one line on an empty day, else the rows and the lists.
const DailyDayContent = ({ day }: { day: ReturnType<typeof useDailyDay> }) => {
  const { t } = useTranslation()
  const sheet = useSheetLayout()
  const [opened, setOpened] = useState<DailyRowDto | null>(null)
  if (day.isError && !day.data) return <WarnNote>{t('dailyPayments.loadFailed')}</WarnNote>
  if (!day.data) return null
  const rows = distinctPaged(
    day.data.pages.map((page) => page.rows.data),
    ({ kind, id }) => `${kind}|${id}`,
  )
  const first = day.data.pages[0]
  if (!first || rows.length === 0)
    return (
      <EmptyBlock>
        <CashIcon />
        <Typography variant="subtitle1" component="p">
          {t('dailyPayments.empty')}
        </Typography>
      </EmptyBlock>
    )
  return (
    <Columns>
      <ColumnStack>
        {sheet ? <DailyCards rows={rows} onOpen={setOpened} /> : <DailyTable rows={rows} onOpen={setOpened} />}
        <ListPager
          shown={rows.length}
          total={first.rows.total}
          hasMore={day.hasNextPage}
          loading={day.isFetchingNextPage}
          onMore={() => {
            void day.fetchNextPage()
          }}
        />
      </ColumnStack>
      <DailySummary day={first} />
      <PaymentDrawer
        row={opened}
        onClose={() => {
          setOpened(null)
        }}
      />
    </Columns>
  )
}

export const DailyDay = ({ day }: { day: ReturnType<typeof useDailyDay> }) => (
  <LoadSwap loading={day.isPending} skeleton={<DailySkeleton />}>
    <DailyDayContent day={day} />
  </LoadSwap>
)
