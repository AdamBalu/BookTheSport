import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Avatar } from 'src/components/Avatar'
import { leftToPay } from 'src/components/booking-fees/benefitState'
import { AlertIcon } from 'src/components/icons/icons'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { StatusBadge } from 'src/components/StatusBadge'
import { formatWindow } from 'src/utils/bookingFormat'
import { telHref } from 'src/utils/contactLinks'
import { initials } from 'src/utils/initials'
import { formatLocalDate, formatMinute, wallClock } from 'src/utils/localTime'
import { formatPhone } from 'src/utils/phone'

import {
  Arrived,
  Badges,
  Divider,
  FlagNote,
  GrowIn,
  NoteList,
  Row,
  Rows,
  StandIn,
  Who,
} from './BookingHoverCard.styles'
import { hoverRows } from './hoverRows'

import type { BookingHoverDto, CalendarBookingDto } from 'src/api/model'

type BookingHoverBodyProps = {
  booking: CalendarBookingDto
  resourceName: string
  summary: BookingHoverDto | undefined
  failed: boolean
  flag: string | null
}

const { receptionCalendar: cal } = mockupTokens

// A value the summary brings: nothing while it is on its way, a stand-in of its size only if it is really late.
const Value = ({ late, failed, children }: { late: boolean; failed: boolean; children: ReactNode }) => {
  const holding = useSkeletonHold(children === null && !failed)
  if (holding)
    return (
      <LateSkeleton inline>
        <StandIn>
          <Skeleton variant="text" width={cal.hoverStandIn} />
        </StandIn>
      </LateSkeleton>
    )
  if (children !== null) return late ? <Arrived>{children}</Arrived> : children
  return null
}

// A part only some bookings have takes its height when it arrives; one already there is simply there.
const Optional = ({ late, children }: { late: boolean; children: ReactNode }) =>
  late ? (
    <GrowIn>
      <div>{children}</div>
    </GrowIn>
  ) : (
    children
  )

// The card in its final shape from what the block knows (name, time, court, state); the summary only fills it in. Keyed by
// booking, so one that was already cached shows complete, with nothing arriving.
export const BookingHoverBody = ({ booking, resourceName, summary, failed, flag }: BookingHoverBodyProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  const [late] = useState(summary === undefined)
  const status = summary?.status ?? booking.status
  const holdExpiresAt = summary ? summary.holdExpiresAt : booking.holdExpiresAt
  const done = status === 'checked_in' && (summary ? summary.benefit === null : booking.benefitMark === null)
  const rows = summary ? hoverRows(summary, t, money) : []
  const hidden = summary ? summary.noteCount - summary.notes.length : 0
  const name = summary?.customer.name ?? booking.customerName
  return (
    <>
      <Who>
        <Avatar aria-hidden>{initials(name)}</Avatar>
        <div>
          <Typography variant="subtitle1">{name}</Typography>
          <Typography variant="caption" component="p">
            {failed && !summary ? (
              t('receptionCalendar.hover.loadError')
            ) : (
              <Value late={late} failed={failed}>
                {summary ? (
                  <>
                    {summary.customer.phoneE164 ? (
                      <a href={telHref(summary.customer.phoneE164)}>{formatPhone(summary.customer.phoneE164)}</a>
                    ) : (
                      t('receptionCalendar.hover.noPhone')
                    )}
                    {!summary.customer.hasAccount && t('receptionCalendar.hover.noAccount')}
                  </>
                ) : null}
              </Value>
            )}
          </Typography>
        </div>
      </Who>
      {summary && (summary.groups.length > 0 || summary.debtMinor > 0 || summary.standing) && (
        <Optional late={late}>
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
              <StatusBadge tone="pending">
                {t('customers.badge.debt', { amount: money(summary.debtMinor) })}
              </StatusBadge>
            )}
            {summary.standing === 'blocked' && <StatusBadge tone="danger">{t('customers.badge.blocked')}</StatusBadge>}
            {summary.standing === 'limited' && (
              <StatusBadge tone="pending">{t('receptionBooking.new.warnLimited')}</StatusBadge>
            )}
          </Badges>
        </Optional>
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
              resource: resourceName,
            })}
          </dd>
        </Row>
      </Rows>
      {rows.length > 0 && (
        <Optional late={late}>
          <Rows>
            {rows.map((row) => (
              <Row key={row.key}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </Row>
            ))}
          </Rows>
        </Optional>
      )}
      <Rows>
        {status === 'held' ? (
          <>
            <Row>
              <dt>{t('receptionCalendar.hover.status')}</dt>
              <dd>{t('receptionCalendar.block.held')}</dd>
            </Row>
            {holdExpiresAt && (
              <Row>
                <dt>{t('receptionCalendar.hover.heldUntil')}</dt>
                <dd>{formatMinute(wallClock(holdExpiresAt, timezone).minute)}</dd>
              </Row>
            )}
          </>
        ) : (
          <>
            {done ? (
              <Row>
                <dt>{t('receptionCalendar.hover.status')}</dt>
                <dd>{t('checkIn.panel.done')}</dd>
              </Row>
            ) : (
              <Row>
                <dt>{t('receptionCalendar.hover.paid')}</dt>
                <dd>
                  <Value late={late} failed={failed}>
                    {summary ? money(summary.payment.paidMinor) : null}
                  </Value>
                </dd>
              </Row>
            )}
            <Row>
              <dt>{t('receptionCalendar.hover.outstanding')}</dt>
              <dd>
                <Value late={late} failed={failed}>
                  {summary ? money(leftToPay(status, summary.benefit, summary.payment.outstandingMinor)) : null}
                </Value>
              </dd>
            </Row>
          </>
        )}
      </Rows>
      {summary && summary.notes.length > 0 && (
        <Optional late={late}>
          <Rows>
            <Row>
              <dt>{t('receptionCalendar.hover.notes')}</dt>
              <NoteList>
                {summary.notes.map((note) => (
                  <span key={note.createdAt}>
                    <span>{note.text}</span>
                    {note.authorName && <span className="by">{note.authorName}</span>}
                  </span>
                ))}
                {hidden > 0 && (
                  <span className="more">{t('receptionCalendar.hover.moreNotes', { count: hidden })}</span>
                )}
              </NoteList>
            </Row>
          </Rows>
        </Optional>
      )}
    </>
  )
}
