import { useEffect, useEffectEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { ConfirmLabel } from 'src/components/ConfirmLabel'
import { VerifyDocumentDialog } from 'src/components/group-membership/VerifyDocumentDialog'
import { CheckIcon, ClockIcon, InfoIcon, QrIcon, StudentIcon } from 'src/components/icons/icons'
import { Enter } from 'src/components/motion/Enter'
import { Notice } from 'src/components/Notice'
import { StatusBadge } from 'src/components/StatusBadge'
import { HiddenText } from 'src/components/visuallyHidden'
import { initials } from 'src/utils/initials'

import { CheckedInLine } from './CheckedInLine'
import { CheckInButton, FlatRow, PanelBody, PersonAvatar, Stack, Who } from './CheckInPanel.styles'
import { CheckInSiblings } from './CheckInSiblings'
import { ReasonRow } from './ReasonRow'
import { reasonRows, type ReasonRowView } from './reasonRows'
import { RefusalRow } from './RefusalRow'
import { RevokeDocumentDialog } from './RevokeDocumentDialog'
import { useCheckIn } from './useCheckIn'
import { useCheckInCopy } from './useCheckInCopy'
import { useCheckInRefresh } from './useCheckInRefresh'

import type { CheckInLookup, ShownCheckIn } from './useCheckInLookup'
import type { CheckInReasonDto } from 'src/api/model'

type CheckInResultViewProps = { shown: ShownCheckIn; lookup: CheckInLookup; onDone?: () => void }

// A window opening in more than a day stays as it is; nobody leaves the result open that long.
const LONGEST_WAIT_MS = 86_400_000
const WAIT_MARGIN_MS = 1000

// The result of a scan or a pick (G-K4 to G-K9): who and when, what needs the desk, the courts, "Odbavit" or what stands
// in its place. Reasons never block it.
export const CheckInResultView = ({ shown, lookup, onDone }: CheckInResultViewProps) => {
  const { t } = useTranslation()
  const copy = useCheckInCopy()
  const { view, via, note, renewed, acted } = shown
  const write = useCheckIn(lookup, onDone)
  const refresh = useCheckInRefresh()
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set())
  const [verifying, setVerifying] = useState<CheckInReasonDto | null>(null)
  const [revoking, setRevoking] = useState<CheckInReasonDto | null>(null)
  const { state, booking } = view
  const reread = () => {
    lookup.reload({ bookingId: view.bookingId }, { note })
  }
  const refreshCustomer = () => {
    refresh([view.bookingId], view.customer.id)
  }

  // The button of a booking waiting for its window comes alive when the window opens, without a new scan.
  const opened = useEffectEvent(reread)
  useEffect(() => {
    if (state.reason !== 'too_early' || state.opensAt === null) return undefined
    const wait = Date.parse(state.opensAt) - Date.parse(view.serverNow)
    if (wait > LONGEST_WAIT_MS) return undefined
    const timer = window.setTimeout(opened, Math.max(0, wait) + WAIT_MARGIN_MS)
    return () => {
      window.clearTimeout(timer)
    }
  }, [state.reason, state.opensAt, view.serverNow])

  const offered = state.allowed ? view.siblings.filter((sibling) => sibling.allowed) : []
  const checkedIn = view.status === 'checked_in'
  // A code scanned again finds the booking checked in: only that, no list to go through (G-K8).
  const scannedAgain = checkedIn && via === 'qr' && !acted
  const showsReasons = state.allowed || (checkedIn && !scannedAgain)
  const rows = showsReasons ? reasonRows(view.reasons, copy) : []
  const needsLook = rows.length > 0
  const courts = view.siblings.length + 1
  const subject = `${view.customer.name} · ${copy.place(view)}`

  const onAction = (reason: CheckInReasonDto, action: ReasonRowView['actions'][number]) => {
    if (action === 'verify') setVerifying(reason)
    else setRevoking(reason)
  }

  return (
    <Enter>
      <PanelBody>
        <HiddenText role="status">{subject}</HiddenText>
        {note && (
          <Notice tone="accent">
            <InfoIcon />
            <span>{t(`checkIn.panel.${note}`)}</span>
          </Notice>
        )}
        <div>
          {via === 'qr' ? (
            <StatusBadge tone="accent">
              <QrIcon />
              {t('checkIn.panel.scanned')}
            </StatusBadge>
          ) : (
            <StatusBadge tone="neutral">{t('checkIn.panel.manual')}</StatusBadge>
          )}
        </div>
        <Who>
          <PersonAvatar aria-hidden>{initials(view.customer.name)}</PersonAvatar>
          <div className="grow">
            <Typography variant="h2" component="p">
              {view.customer.name}
            </Typography>
            <Typography variant="subtitle1" className="tnum">
              {copy.place(view)}
            </Typography>
            <Typography variant="caption" component="p">
              {[
                booking.activityName,
                t('receptionBooking.new.minutes', { count: booking.minutes }),
                ...(courts > 1 ? [t('checkIn.panel.courts', { count: courts })] : []),
              ].join(' · ')}
            </Typography>
          </div>
        </Who>
        {showsReasons && (
          <Stack>
            <Typography variant="subtitle1">
              {t(needsLook ? 'checkIn.panel.check' : 'checkIn.panel.nothing')}
            </Typography>
            {rows.map(({ reason, row }) => (
              <ReasonRow
                key={row.key}
                row={row}
                onAction={(action) => {
                  onAction(reason, action)
                }}
              />
            ))}
            {view.confirmations.map((confirmation) => (
              <FlatRow key={confirmation.groupId}>
                <StudentIcon />
                <div className="grow">
                  <Typography variant="subtitle1" className="tnum">
                    {confirmation.validUntil
                      ? t('checkIn.confirmation.until', {
                          group: confirmation.groupName,
                          date: copy.date(confirmation.validUntil),
                        })
                      : t('checkIn.confirmation.valid', { group: confirmation.groupName })}
                  </Typography>
                  <Typography variant="caption" component="p">
                    {t('checkIn.confirmation.caption')}
                  </Typography>
                </div>
                <StatusBadge tone="done" aria-label={t('checkIn.panel.done')}>
                  <CheckIcon />
                </StatusBadge>
              </FlatRow>
            ))}
            {renewed && (
              <Notice tone="accent">
                <InfoIcon />
                <span>{t('checkIn.panel.samePrice')}</span>
              </Notice>
            )}
          </Stack>
        )}
        {state.reason === 'too_early' && state.opensAt && (
          <Notice tone="accent">
            <ClockIcon />
            <span>{copy.opensAt(state.opensAt, view.serverNow)}</span>
          </Notice>
        )}
        <CheckInSiblings
          siblings={view.siblings}
          offering={state.allowed}
          unticked={unticked}
          onToggle={(bookingId) => {
            setUnticked((current) => {
              const next = new Set(current)
              if (!next.delete(bookingId)) next.add(bookingId)
              return next
            })
          }}
        />
        {state.allowed || state.reason === 'too_early' || write.done ? (
          <CheckInButton
            data-done={write.done}
            aria-live="polite"
            loading={write.pending}
            disabled={!state.allowed && !write.done}
            onClick={() => {
              if (write.done) return
              write.checkIn(
                shown,
                offered
                  .filter((sibling) => !unticked.has(sibling.bookingId))
                  .map((sibling) => ({ bookingId: sibling.bookingId, expectedVersion: sibling.version })),
              )
            }}
          >
            <ConfirmLabel
              label={
                <>
                  <CheckIcon />
                  {t('checkIn.panel.action')}
                </>
              }
              doneLabel={t('checkIn.panel.done')}
              done={write.done}
            />
          </CheckInButton>
        ) : checkedIn ? (
          <CheckedInLine
            view={view}
            subject={subject}
            again={scannedAgain}
            onUndone={(fresh) => {
              lookup.replace({ view: fresh, note: 'undone', acted: false })
            }}
            onChanged={() => {
              lookup.reload({ bookingId: view.bookingId }, { note: 'changed' })
            }}
          />
        ) : (
          <RefusalRow view={view} />
        )}
      </PanelBody>
      <VerifyDocumentDialog
        customer={view.customer}
        group={verifying?.groupId ? { groupId: verifying.groupId, validUntil: verifying.date } : null}
        onSettled={refreshCustomer}
        onDone={() => {
          lookup.reload({ bookingId: view.bookingId }, { renewed: true })
        }}
        onClose={() => {
          setVerifying(null)
        }}
      />
      <RevokeDocumentDialog
        customer={view.customer}
        membership={
          revoking && revoking.membershipId !== null
            ? { id: revoking.membershipId, groupName: revoking.groupName ?? '' }
            : null
        }
        onDone={() => {
          refreshCustomer()
          reread()
        }}
        onClose={() => {
          setRevoking(null)
        }}
      />
    </Enter>
  )
}
