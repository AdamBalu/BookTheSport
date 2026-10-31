import { useEffect, useEffectEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Skeleton, Typography } from '@mui/material'

import { useReceptionBookingsSummary } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { mockupTokens } from 'src/app/tokens'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { SecondaryButton } from 'src/components/AppDialog.styles'
import { Avatar } from 'src/components/Avatar'
import { leftToPay } from 'src/components/booking-fees/benefitState'
import { AlertIcon, CheckIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'
import { formatWindow } from 'src/utils/bookingFormat'
import { telHref } from 'src/utils/contactLinks'
import { initials } from 'src/utils/initials'
import { formatLocalDate, formatMinute, wallClock } from 'src/utils/localTime'
import { formatPhone } from 'src/utils/phone'

import { useCheckInDialogStore } from '../detail/checkInDialog.store'
import {
  Actions,
  Badges,
  Card,
  CardPopper,
  Divider,
  FlagNote,
  NoteList,
  Row,
  Rows,
  Who,
} from './BookingHoverCard.styles'
import { hoverRows } from './hoverRows'

import type { BookingHoverDto } from 'src/api/model'

type BookingHoverCardProps = {
  bookingId: string
  anchor: HTMLElement
  // The closure or outside-hours line the grid knows from the day (G-R4), else null.
  flag: string | null
  onOpen: () => void
  onEnter: () => void
  onLeave: () => void
  onDismiss: () => void
}

const { customerSearch: search, receptionCalendar: cal, space } = mockupTokens
const SKELETON_ROWS = [0, 1, 2]

const CardSkeleton = () => (
  <>
    <Who>
      <Skeleton variant="circular" width={space.avatar} height={space.avatar} />
      <div>
        <Skeleton variant="text" width={search.skeletonLine} />
        <Skeleton variant="text" width={search.skeletonName} />
      </div>
    </Who>
    <Divider />
    {SKELETON_ROWS.map((row) => (
      <Skeleton key={row} variant="text" />
    ))}
  </>
)

const SummaryBody = ({ summary, flag }: { summary: BookingHoverDto; flag: string | null }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  const { customer, booking, payment } = summary
  const held = summary.status === 'held'
  const hidden = summary.noteCount - summary.notes.length
  return (
    <>
      <Who>
        <Avatar aria-hidden>{initials(customer.name)}</Avatar>
        <div>
          <Typography variant="subtitle1">{customer.name}</Typography>
          <Typography variant="caption" component="p">
            {customer.phoneE164 ? (
              <a href={telHref(customer.phoneE164)}>{formatPhone(customer.phoneE164)}</a>
            ) : (
              t('receptionCalendar.hover.noPhone')
            )}
            {!customer.hasAccount && t('receptionCalendar.hover.noAccount')}
          </Typography>
        </div>
      </Who>
      {(summary.groups.length > 0 || summary.debtMinor > 0 || summary.standing) && (
        <Badges>
          {summary.groups.map((group) => (
            <StatusBadge key={group.name} tone="accent">
              {group.validUntil
                ? t('customers.badge.groupUntil', {
                    name: group.name,
                    date: formatLocalDate(group.validUntil, i18n.language, true),
                  })
                : group.name}
            </StatusBadge>
          ))}
          {summary.debtMinor > 0 && (
            <StatusBadge tone="pending">{t('customers.badge.debt', { amount: money(summary.debtMinor) })}</StatusBadge>
          )}
          {summary.standing === 'blocked' && <StatusBadge tone="danger">{t('customers.badge.blocked')}</StatusBadge>}
          {summary.standing === 'limited' && (
            <StatusBadge tone="pending">{t('receptionBooking.new.warnLimited')}</StatusBadge>
          )}
        </Badges>
      )}
      {flag && (
        <FlagNote tone="caution">
          <AlertIcon />
          <span>{flag}</span>
        </FlagNote>
      )}
      <Divider />
      <Rows>
        <Row>
          <dt>{t('receptionCalendar.hover.booking')}</dt>
          <dd>
            {t('receptionCalendar.hover.when', {
              window: formatWindow(booking.startMinute, booking.endMinute),
              resource: booking.resourceName,
            })}
          </dd>
        </Row>
        {hoverRows(summary, t, money).map((row) => (
          <Row key={row.key}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </Row>
        ))}
        {held ? (
          <>
            <Row>
              <dt>{t('receptionCalendar.hover.status')}</dt>
              <dd>{t('receptionCalendar.block.held')}</dd>
            </Row>
            {summary.holdExpiresAt && (
              <Row>
                <dt>{t('receptionCalendar.hover.heldUntil')}</dt>
                <dd>{formatMinute(wallClock(summary.holdExpiresAt, timezone).minute)}</dd>
              </Row>
            )}
          </>
        ) : (
          <>
            {summary.status === 'checked_in' && summary.benefit === null ? (
              <Row>
                <dt>{t('receptionCalendar.hover.status')}</dt>
                <dd>{t('checkIn.panel.done')}</dd>
              </Row>
            ) : (
              <Row>
                <dt>{t('receptionCalendar.hover.paid')}</dt>
                <dd>{money(payment.paidMinor)}</dd>
              </Row>
            )}
            <Row>
              <dt>{t('receptionCalendar.hover.outstanding')}</dt>
              <dd>{money(leftToPay(summary.status, summary.benefit, payment.outstandingMinor))}</dd>
            </Row>
          </>
        )}
        {summary.notes.length > 0 && (
          <Row>
            <dt>{t('receptionCalendar.hover.notes')}</dt>
            <NoteList>
              {summary.notes.map((note) => (
                <span key={note.createdAt}>
                  <span>{note.text}</span>
                  {note.authorName && <span className="by">{note.authorName}</span>}
                </span>
              ))}
              {hidden > 0 && <span className="more">{t('receptionCalendar.hover.moreNotes', { count: hidden })}</span>}
            </NoteList>
          </Row>
        )}
      </Rows>
    </>
  )
}

// The hover card of a block (CAL-2, G-R11, D1): who, groups valid on the day, debt and standing, the booking and its
// money, the two newest notes, "Otevřít". Reading it is a logged view (hover_view), so it is asked for only once the
// card opens and never prefetched (§2.8).
export const BookingHoverCard = ({
  bookingId,
  anchor,
  flag,
  onOpen,
  onEnter,
  onLeave,
  onDismiss,
}: BookingHoverCardProps) => {
  const { t } = useTranslation()
  const summary = useReceptionBookingsSummary(bookingId, { query: { refetchOnWindowFocus: false } })
  const openCheckIn = useCheckInDialogStore((state) => state.open)
  const dismiss = useEffectEvent(onDismiss)
  // Esc closes the card wherever the focus is (a pointer's hover leaves it on the page).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])
  return (
    <CardPopper
      open
      anchorEl={anchor}
      placement="right-start"
      modifiers={[{ name: 'offset', options: { offset: [0, cal.hoverOffset] } }]}
    >
      <Card
        role="dialog"
        aria-label={t('receptionCalendar.hover.label')}
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
      >
        {summary.isSuccess ? (
          <SummaryBody summary={summary.data} flag={flag} />
        ) : summary.isError ? (
          <Typography variant="caption" component="p">
            {t('receptionCalendar.hover.loadError')}
          </Typography>
        ) : (
          <CardSkeleton />
        )}
        <Actions>
          <SecondaryButton size="small" fullWidth onClick={onOpen}>
            {t('receptionCalendar.hover.open')}
          </SecondaryButton>
          {summary.data?.checkIn.allowed && (
            <Button
              size="small"
              fullWidth
              startIcon={<CheckIcon />}
              onClick={() => {
                onDismiss()
                openCheckIn(bookingId)
              }}
            >
              {t('checkIn.title')}
            </Button>
          )}
        </Actions>
      </Card>
    </CardPopper>
  )
}
