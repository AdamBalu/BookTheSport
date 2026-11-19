import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { entryLabel } from 'src/components/credit/creditEntryLabel'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { ErrorView } from 'src/components/ErrorView'
import { WalletIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { MyDocumentLink } from 'src/components/payment/MyDocumentLink'
import { StatusBadge } from 'src/components/StatusBadge'
import { formatCalendarDate } from 'src/utils/calendarDate'

import { debtName } from './wallet.format'
import { useWalletEntryPages } from './wallet.queries'
import { EmptyCard, EntryAmount, EntryDocument, EntryRow, EntryText, Group } from './WalletView.styles'

import type { CreditEntryDto, MyBookingSummaryDto } from 'src/api/model'

const SKELETON_ROWS = 5

export const EntriesSkeleton = () => {
  const { t } = useTranslation()
  return (
    <ListSurface role="status" aria-busy="true" aria-label={t('wallet.loading')}>
      {Array.from({ length: SKELETON_ROWS }, (_, index) => (
        <EntryRow key={index} aria-hidden>
          <EntryText>
            <Typography variant="body1" component="div">
              <Skeleton variant="text" width="50%" />
            </Typography>
            <Typography variant="caption" component="div">
              <Skeleton variant="text" width="30%" />
            </Typography>
          </EntryText>
          <Skeleton variant="text" width={mockupTokens.space.listItemHeight} />
        </EntryRow>
      ))}
    </ListSurface>
  )
}

const signedMoney = (minor: number, money: (minor: number) => string) =>
  minor > 0 ? `+${money(minor)}` : `−${money(-minor)}`

const EntryLine = ({ entry }: { entry: CreditEntryDto }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  return (
    <EntryRow>
      <EntryText>
        <Typography variant="body1" component="p">
          {entryLabel(entry, t)}
        </Typography>
        <Typography variant="caption" component="p" className="tnum">
          {formatCalendarDate(entry.at, timezone, i18n.language)}
        </Typography>
      </EntryText>
      <EntryAmount plus={entry.amountMinor > 0}>{signedMoney(entry.amountMinor, money)}</EntryAmount>
      {entry.document?.ready && (
        <EntryDocument>
          <MyDocumentLink document={entry.document} />
        </EntryDocument>
      )}
    </EntryRow>
  )
}

const DebtLine = ({ debt }: { debt: MyBookingSummaryDto }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  return (
    <EntryRow>
      <EntryText>
        <Typography variant="body1" component="p">
          {t('wallet.debt.row', { name: debtName(debt, t) })}
        </Typography>
        <Typography variant="caption" component="p" className="tnum">
          {formatCalendarDate(debt.startsAt, timezone, i18n.language)}
        </Typography>
      </EntryText>
      <StatusBadge tone="pending">{money(debt.owedMinor)}</StatusBadge>
    </EntryRow>
  )
}

// "Pohyby" (G-KC1, G-KC4): what is still unpaid on top, as drawn, then the account's rows, newest first.
export const WalletEntries = ({ debts }: { debts: MyBookingSummaryDto[] }) => {
  const { t } = useTranslation()
  const pages = useWalletEntryPages()
  const entries = pages.data?.pages.flatMap((page) => page.data) ?? []
  const list = () => {
    if (pages.isError) return <ErrorView inline title={t('wallet.entriesError')} />
    if (!pages.data) return null
    if (entries.length === 0 && debts.length === 0)
      return (
        <EmptyCard>
          <EmptyBlock>
            <WalletIcon />
            {t('wallet.empty')}
          </EmptyBlock>
        </EmptyCard>
      )
    return (
      <>
        <ListSurface>
          {debts.map((debt) => (
            <DebtLine key={debt.id} debt={debt} />
          ))}
          {entries.map((entry) => (
            <EntryLine key={entry.id} entry={entry} />
          ))}
        </ListSurface>
        {pages.hasNextPage && (
          <div>
            <Button
              variant="text"
              size="small"
              loading={pages.isFetchingNextPage}
              onClick={() => {
                void pages.fetchNextPage()
              }}
            >
              {t('myBookings.loadMore')}
            </Button>
          </div>
        )}
      </>
    )
  }
  return (
    <Group>
      <Typography variant="groupLabel" component="h2">
        {t('wallet.entries')}
      </Typography>
      <LoadSwap loading={pages.isPending} skeleton={<EntriesSkeleton />}>
        {list()}
      </LoadSwap>
    </Group>
  )
}
