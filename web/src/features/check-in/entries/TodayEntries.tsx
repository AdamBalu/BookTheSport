import { useTranslation } from 'react-i18next'
import { Card, Skeleton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { useEntriesGetToday } from 'src/api/endpoints/entries/entries'
import { mockupTokens } from 'src/app/tokens'
import { useCentre } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, TicketIcon } from 'src/components/icons/icons'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { StateIcon } from 'src/components/StateIcon'
import { HiddenText } from 'src/components/visuallyHidden'

import { TimeColumn } from '../CheckInView.styles'
import { entryClock, rowCaption } from './entries.format'

import type { EntryRowDto } from 'src/api/model'

const { checkIn: ck } = mockupTokens
const REFRESH_MS = 30_000
const SKELETON_ROWS = [0, 1, 2]

const Grow = styled('div')({ flex: 1, minWidth: 0 })

type TodayEntriesProps = { undoingId: string | null; onUndo: (entry: EntryRowDto) => void }

const TodaySkeleton = () => {
  const { t } = useTranslation()
  return (
    <ListSurface>
      <HiddenText role="status">{t('entries.panel.loading')}</HiddenText>
      {SKELETON_ROWS.map((row) => (
        <ListRow key={row} aria-hidden>
          <Skeleton variant="text" width={ck.timeColumn} />
          <Grow>
            <Skeleton variant="text" width={ck.arrivalSkeletonName} />
            <Skeleton variant="text" width={ck.arrivalSkeletonLine} />
          </Grow>
        </ListRow>
      ))}
    </ListSurface>
  )
}

// G-CM13: today's entries, newest first, the count in the heading only.
export const TodayEntries = ({ undoingId, onUndo }: TodayEntriesProps) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  const today = useEntriesGetToday({
    query: { refetchInterval: REFRESH_MS, refetchOnWindowFocus: true, retry: false },
  })
  // A failed re-read says so rather than showing an old list under its error.
  const data = today.isError ? undefined : today.data
  const entries = data?.entries ?? []
  const more = data ? data.total - entries.length : 0
  return (
    <>
      <Typography variant="subtitle1" component="h2" className="tnum">
        {data ? t('entries.today.title', { count: data.total }) : t('entries.today.heading')}
      </Typography>
      <LoadSwap loading={today.isPending} skeleton={<TodaySkeleton />}>
        {today.isError && (
          <Card>
            <EmptyBlock>
              <StateIcon warn>
                <AlertIcon />
              </StateIcon>
              <Typography variant="subtitle1">{t('entries.today.loadError')}</Typography>
              <Button loading={today.isFetching} variant="text" size="small" onClick={() => void today.refetch()}>
                {t('entries.today.retry')}
              </Button>
            </EmptyBlock>
          </Card>
        )}
        {data && entries.length === 0 && (
          <Card>
            <EmptyBlock>
              <TicketIcon />
              <Typography variant="subtitle1">{t('entries.today.empty')}</Typography>
            </EmptyBlock>
          </Card>
        )}
        {entries.length > 0 && (
          <ListSurface>
            {entries.map((entry) => (
              <ListRow key={entry.id}>
                <TimeColumn className="tnum">{entryClock(entry.at, timezone)}</TimeColumn>
                <Grow>
                  <Typography variant="subtitle1">{`${entry.firstName} ${entry.lastName}`}</Typography>
                  <Typography variant="caption" component="p">
                    {rowCaption(entry, t)}
                  </Typography>
                </Grow>
                {entry.undoable && (
                  <Button
                    variant="text"
                    size="small"
                    aria-label={t('entries.today.undoFor', { name: `${entry.firstName} ${entry.lastName}` })}
                    loading={undoingId === entry.id}
                    onClick={() => {
                      onUndo(entry)
                    }}
                  >
                    {t('entries.today.undo')}
                  </Button>
                )}
              </ListRow>
            ))}
          </ListSurface>
        )}
        {more > 0 && (
          <Typography variant="caption" component="p">
            {t('entries.today.more', { count: more })}
          </Typography>
        )}
      </LoadSwap>
    </>
  )
}
