import { useTranslation } from 'react-i18next'
import { Button, Typography, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { useMoney } from 'src/centre/useMoney'
import { CloseIcon } from 'src/components/icons/icons'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { formatBookingDay, formatWindow } from 'src/utils/bookingFormat'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import {
  CourtChip,
  Divider,
  Dock,
  Figure,
  Grow,
  Hint,
  PriceRow,
  RemoveCourt,
  Row,
  SideCard,
} from './SelectionSummary.styles'
import { useSelectionCheckout } from './useSelectionCheckout'

import type { lengthIssue, PickedSelection } from './pickedSelection'
import type { ReactNode } from 'react'

type SelectionSummaryProps = {
  picked: PickedSelection
  variant: 'dock' | 'side'
  issue: ReturnType<typeof lengthIssue>
  blocked: boolean
  courtChange?: ReactNode
  onRemoveCourt?: (resourceId: string) => void
  onCleared: () => void
}

const joined = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ')

// The running selection (§9 SelectionSummary): the phone's dock and the calendar's summary row, or the desktop's
// "Vaše rezervace" card in time slots mode. Court chips with × when the calendar holds several courts (G34).
export const SelectionSummary = ({
  picked,
  variant,
  issue,
  blocked,
  courtChange,
  onRemoveCourt,
  onCleared,
}: SelectionSummaryProps) => {
  const { t, i18n } = useTranslation()
  const theme = useTheme()
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })
  const money = useMoney()
  const { price, state, proceed, pending, refusal } = useSelectionCheckout(picked, onCleared)
  const { activity, date, start, minutes, courts } = picked
  const several = courts.length > 1
  const chips = several && onRemoveCourt !== undefined
  const names = courts.map(({ name }) => name).join(', ')
  const window = formatWindow(start, start + minutes)
  const day = formatBookingDay(date, i18n.language)
  const length = t('booking.summary.minutes', { minutes })
  const count = several && t('booking.summary.courts', { count: courts.length })
  const priceText =
    state === 'unpriced' ? (
      t('booking.summary.unpriced')
    ) : price.data ? (
      <NumberGlide value={price.data.totalMinor} format={money} step={MINOR_PER_MAJOR} />
    ) : null
  const hint = issue
    ? issue.kind === 'tooShort'
      ? t('booking.summary.tooShort', { minutes: issue.minutes })
      : t('booking.summary.lengths', { lengths: activity.offeredMinutes.join(t('booking.summary.or')) })
    : state === 'unpriced'
      ? t('booking.summary.unpricedNote')
      : state === 'prepay'
        ? t('errors.ONLINE_PAYMENT_UNAVAILABLE')
        : state === 'onboarding'
          ? t('booking.summary.onboarding')
          : null
  const disabled = issue !== null || state === 'unpriced' || state === 'prepay' || blocked || pending
  // G34/G35 phone dock: a row with a small button; a column with a full-width one under a note (G2, G3, G12, G35).
  const column = variant === 'dock' && !desktop && (state === 'onboarding' || hint !== null || refusal !== null)
  const action = (
    <Button
      size={variant === 'dock' && !desktop && !column ? 'small' : 'medium'}
      fullWidth={variant === 'side' || column}
      disabled={disabled}
      onClick={proceed}
    >
      {state === 'guest'
        ? t('booking.summary.signInContinue')
        : state === 'onboarding'
          ? t('booking.summary.completeProfile')
          : t('booking.summary.continue')}
    </Button>
  )
  const courtChips = chips && (
    <Row>
      {courts.map(({ id, name }) => (
        <CourtChip key={id}>
          {name}
          <RemoveCourt
            aria-label={t('booking.summary.removeCourt', { resource: name })}
            onClick={() => {
              onRemoveCourt(id)
            }}
          >
            <CloseIcon />
          </RemoveCourt>
        </CourtChip>
      ))}
    </Row>
  )
  const signInNote = state === 'guest' && t('booking.summary.signInNote')
  const lines = (title: string, caption: ReactNode) => (
    <Grow>
      <Typography variant="subtitle1">{title}</Typography>
      {courtChips}
      {hint && !refusal ? <Hint>{hint}</Hint> : <Typography variant="caption">{caption}</Typography>}
      {refusal && <Hint role="alert">{refusal}</Hint>}
    </Grow>
  )

  if (variant === 'side')
    return (
      <SideCard component="section" aria-label={t('booking.summary.title')}>
        <Typography variant="caption">{t('booking.summary.title')}</Typography>
        <Typography variant="h2" component="p">
          {joined(day, window)}
        </Typography>
        <Typography variant="caption">
          {joined(activity.name, names)}
          {courtChange && <> · {courtChange}</>}
        </Typography>
        {count && <Typography variant="caption">{joined(count, length)}</Typography>}
        <Divider />
        <PriceRow>
          <Typography variant="subtitle1" component="span">
            {t('booking.summary.price')}
          </Typography>
          <Typography variant="figure" component="span">
            <Figure>{priceText}</Figure>
          </Typography>
        </PriceRow>
        {(hint ?? refusal) && <Hint role={refusal ? 'alert' : undefined}>{refusal ?? hint}</Hint>}
        {action}
      </SideCard>
    )

  if (desktop)
    return (
      <Dock column={false} aria-label={t('booking.summary.title')}>
        {lines(
          chips ? joined(day, window) : joined(day, window, names),
          joined(activity.name, count, length, signInNote),
        )}
        {priceText && (
          <Typography variant="h2" component="span">
            <Figure>{priceText}</Figure>
          </Typography>
        )}
        {action}
      </Dock>
    )

  const caption = (
    <>
      {joined(count || day, length, signInNote)}
      {priceText && <> · {priceText}</>}
      {courtChange && <> · {courtChange}</>}
    </>
  )
  return (
    <Dock column={column} aria-label={t('booking.summary.title')}>
      {lines(chips ? window : joined(window, names), caption)}
      {action}
    </Dock>
  )
}
