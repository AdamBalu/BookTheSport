import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { BenefitCardIcon, CashIcon, CheckIcon, InfoIcon, PlusIcon, StudentIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { StatusBadge } from 'src/components/StatusBadge'

import { BenefitCardsBlock } from './BenefitCardsBlock'
import { FlatRow, Stack, UndoButton, WarningRow } from './CheckInPanel.styles'
import { ReasonRow } from './ReasonRow'
import { reasonRows, type ReasonRowView } from './reasonRows'
import { useCheckInCopy } from './useCheckInCopy'

import type { BenefitCards } from './useBenefitCards'
import type { CheckInBenefitCardsDto, CheckInReasonDto, CheckInViewDto } from 'src/api/model'

type CheckInChecksProps = {
  view: CheckInViewDto
  cards: BenefitCards
  renewed: boolean
  onAction: (reason: CheckInReasonDto, action: ReasonRowView['actions'][number]) => void
}

// G-B9: after "Odbavit", what was used and what is left, on the warning tint while something is.
const ConfirmedCards = ({ entry, named }: { entry: CheckInBenefitCardsDto; named: boolean }) => {
  const { t, money } = useCheckInCopy()
  const used = entry.cardsUsed ?? 0
  const amount = money(entry.outstandingMinor)
  const declared = entry.cardsDeclared
  const line =
    declared > 0 && used <= declared
      ? t('checkIn.benefit.result', { used, count: declared, amount })
      : t('checkIn.benefit.resultOnly', { used, amount })
  const text = (
    <Typography variant="subtitle1" className="grow tnum">
      {named ? `${line} · ${entry.resourceName}` : line}
    </Typography>
  )
  return entry.outstandingMinor > 0 ? (
    <WarningRow>
      <CashIcon />
      {text}
    </WarningRow>
  ) : (
    <FlatRow>
      <BenefitCardIcon />
      {text}
    </FlatRow>
  )
}

// "Přidat kartu" on a court with no use (G-B10, G-B11). A sibling says what it owes itself: reasons name the scanned
// booking alone.
const AddCardRows = ({ cards }: { cards: BenefitCards }) => {
  const { t, money } = useCheckInCopy()
  return cards.closed.map((entry) => (
    <Stack key={entry.bookingId}>
      {entry.bookingId !== cards.scannedId && (
        <WarningRow>
          <CashIcon />
          <Typography variant="subtitle1" className="grow tnum">
            {t('checkIn.benefit.unpaidCourt', { amount: money(entry.outstandingMinor), resource: entry.resourceName })}
          </Typography>
        </WarningRow>
      )}
      <UndoButton
        variant="text"
        size="small"
        startIcon={<PlusIcon />}
        onClick={() => {
          cards.open(entry)
        }}
      >
        {cards.showCourts ? t('checkIn.benefit.addCourt', { resource: entry.resourceName }) : t('checkIn.benefit.add')}
      </UndoButton>
    </Stack>
  ))
}

// What the desk should look at before "Odbavit": the cards first, then each reason and each confirmation. Reasons never
// block the check-in.
export const CheckInChecks = ({ view, cards, renewed, onAction }: CheckInChecksProps) => {
  const { t } = useTranslation()
  const copy = useCheckInCopy()
  const rows = reasonRows(
    view.reasons.filter((reason) => !(reason.kind === 'unpaid' && cards.hidesUnpaid)),
    copy,
  )
  const confirmed = view.status === 'checked_in' ? cards.confirmed : []
  const needsLook = rows.length > 0 || cards.groups.length > 0 || cards.closed.length > 0
  const isUnpaid = ({ reason }: (typeof rows)[number]) => reason.kind === 'unpaid'
  const rowOf = ({ reason, row }: (typeof rows)[number]) => (
    <ReasonRow
      key={row.key}
      row={row}
      onAction={(action) => {
        onAction(reason, action)
      }}
    />
  )
  return (
    <Stack>
      {(needsLook || confirmed.length === 0) && (
        <Typography variant="subtitle1">{t(needsLook ? 'checkIn.panel.check' : 'checkIn.panel.nothing')}</Typography>
      )}
      <BenefitCardsBlock cards={cards} />
      {confirmed.map((entry) => (
        <ConfirmedCards key={entry.bookingId} entry={entry} named={confirmed.length > 1} />
      ))}
      {rows.filter(isUnpaid).map(rowOf)}
      <AddCardRows cards={cards} />
      {rows.filter((row) => !isUnpaid(row)).map(rowOf)}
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
  )
}
