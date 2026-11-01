import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { formatDayLabel, formatDayMonth, formatWeekday, formatWeekdayName } from 'src/components/date/dateFormat'
import { dayjs } from 'src/components/date/dayjs'
import { DayTitlePicker } from 'src/components/date/DayTitlePicker'
import { ChevronLeftIcon, ChevronRightIcon } from 'src/components/icons/icons'
import { PageStack } from 'src/components/PageStack'
import { SegmentedControl } from 'src/components/SegmentedControl'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { addDays } from 'src/utils/localTime'

import { DailyDay } from './DailyDay'
import { useDailyDay } from './dailyPayments.queries'
import { DayNav, DayTabs, HeadRow, ToolRow } from './DailyPayments.styles'
import { DailyTools } from './DailyTools'
import { OpenItems } from './OpenItems'
import { useDailyParams } from './useDailyParams'

// screen-reception-daily-payments (PAY-5, G-P5): the day's rows and plain lists, no tiles and no opening float (D3); the
// second tab is what is still unpaid. Every figure comes from the server.
export const DailyPaymentsView = () => {
  const { t, i18n } = useTranslation()
  const sheet = useSheetLayout()
  const { tab, date, staffMemberId, update } = useDailyParams()
  const dayQuery = useDailyDay(date, staffMemberId)
  const day = dayjs(date)
  const dayTitle = sheet
    ? `${formatWeekday(day, i18n.language)} ${formatDayMonth(day, i18n.language)}`
    : `${formatWeekdayName(day, i18n.language)} ${formatDayLabel(day, i18n.language)}`
  const dayNav = tab === 'day' && (
    <DayNav>
      <IconButton
        aria-label={t('dailyPayments.prevDay')}
        onClick={() => {
          update({ date: addDays(date, -1) })
        }}
      >
        <ChevronLeftIcon />
      </IconButton>
      <DayTitlePicker
        title={dayTitle}
        date={date}
        onChange={(next) => {
          update({ date: next })
        }}
      />
      <IconButton
        aria-label={t('dailyPayments.nextDay')}
        onClick={() => {
          update({ date: addDays(date, 1) })
        }}
      >
        <ChevronRightIcon />
      </IconButton>
    </DayNav>
  )
  const first = dayQuery.data?.pages[0]
  const tools = tab === 'day' && (
    <DailyTools
      date={date}
      staffMemberId={staffMemberId}
      options={first?.staffOptions ?? []}
      empty={(first?.rows.total ?? 0) === 0}
      onStaff={(staff) => {
        update({ staff })
      }}
    />
  )
  return (
    <PageStack>
      <HeadRow>
        <Typography variant="h1">{t('dailyPayments.title')}</Typography>
        {dayNav}
        {!sheet && (
          <>
            <span className="grow" />
            {tools}
          </>
        )}
      </HeadRow>
      <DayTabs>
        <SegmentedControl
          label={t('dailyPayments.title')}
          value={tab}
          options={[
            { value: 'day', label: t('dailyPayments.tab.day') },
            { value: 'open', label: t('dailyPayments.tab.open') },
          ]}
          onChange={(next) => {
            update({ tab: next === 'open' ? 'open' : null })
          }}
        />
      </DayTabs>
      {sheet && tools && <ToolRow>{tools}</ToolRow>}
      {tab === 'day' ? <DailyDay day={dayQuery} /> : <OpenItems />}
    </PageStack>
  )
}
