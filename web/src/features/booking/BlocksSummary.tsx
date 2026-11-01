import { type MouseEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'
import { CloseIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'
import { formatBookingDay, formatWindow } from 'src/utils/bookingFormat'

import {
  BarTotal,
  BarZone,
  BlockRow,
  BlockRows,
  Dock,
  Figure,
  Grow,
  Hint,
  RemoveBlock,
  TotalRow,
} from './SelectionSummary.styles'

import type { PickedSelection } from './pickedSelection'
import type { SummaryPlace } from './SelectionSummary'
import type { SummaryContent } from './useSummaryContent'

type BlocksSummaryProps = {
  picked: PickedSelection
  place: SummaryPlace
  content: SummaryContent
  limitNote?: string | null
  onRemove: (resourceId: string) => void
}

// The blocks on several courts, each with its own time (G34): a row per block ("Kurt 2 · 18:00–19:00",
// its price, ×), then "Celkem" and one "Pokračovat". From three blocks the phone folds them into "3 kurty · total" with
// "Zobrazit výběr" opening the list in a sheet (G35-sheet).
export const BlocksSummary = ({ picked, place, content, limitNote = null, onRemove }: BlocksSummaryProps) => {
  const { t, i18n } = useTranslation()
  const { total, hint, refusal, label, proceed, courtPrice } = content
  const [sheetAnchor, setSheetAnchor] = useState<HTMLElement | null>(null)
  const day = formatBookingDay(picked.date, i18n.language)
  const folded = place === 'phone' && picked.blocks.length >= mockupTokens.booking.foldFrom
  const note = (hint ?? refusal ?? limitNote) && (
    <Hint role={refusal ? 'alert' : hint ? undefined : 'status'}>{refusal ?? hint ?? limitNote}</Hint>
  )
  const action = (full: boolean) => (
    <Button fullWidth={full} loading={content.pending} disabled={content.disabled} onClick={proceed}>
      {label}
    </Button>
  )
  const rows = (
    <BlockRows>
      {picked.blocks.map(({ id, name, start, minutes }) => (
        <BlockRow key={id}>
          <span className="when">
            {t('booking.summary.block', { resource: name, window: formatWindow(start, start + minutes) })}
          </span>
          <span className="price">{courtPrice(id)}</span>
          <RemoveBlock
            aria-label={t('booking.summary.removeCourt', { resource: name })}
            onClick={() => {
              onRemove(id)
            }}
          >
            <CloseIcon />
          </RemoveBlock>
        </BlockRow>
      ))}
    </BlockRows>
  )
  const totalBlock = (
    <Grow>
      <Typography variant="caption">{t('booking.summary.totalOn', { day })}</Typography>
      <Typography variant="h2" component="p">
        <Figure>{total}</Figure>
      </Typography>
    </Grow>
  )

  if (place === 'dock')
    return (
      <Dock column={false} aria-label={t('booking.summary.title')}>
        <Grow>
          <Typography variant="caption" component="p">
            {t('booking.summary.title')}
          </Typography>
          <Typography variant="subtitle1">
            {t('booking.summary.dayActivity', { day, activity: picked.activity.name })}
          </Typography>
          {rows}
          {note}
        </Grow>
        <BarZone>
          <BarTotal>
            <Typography variant="caption">{t('booking.summary.total')}</Typography>
            <Typography variant="h2" component="span">
              <Figure>{total}</Figure>
            </Typography>
          </BarTotal>
          {action(false)}
        </BarZone>
      </Dock>
    )

  if (folded)
    return (
      <Dock column={false} sticky aria-label={t('booking.summary.title')}>
        <Grow>
          <Typography variant="subtitle1">
            {t('booking.summary.courts', { count: picked.blocks.length })}
            {total && <> · {total}</>}
          </Typography>
          <Button
            variant="text"
            onClick={(event: MouseEvent<HTMLElement>) => {
              setSheetAnchor(event.currentTarget)
            }}
          >
            {t('booking.summary.showAll')}
          </Button>
          {note}
        </Grow>
        {action(false)}
        <ResponsiveSurface
          open={sheetAnchor !== null}
          anchorEl={sheetAnchor}
          onClose={() => {
            setSheetAnchor(null)
          }}
          title={t('booking.summary.sheetTitle', { day })}
          footer={
            <TotalRow>
              {totalBlock}
              {action(false)}
            </TotalRow>
          }
        >
          {rows}
        </ResponsiveSurface>
      </Dock>
    )

  return (
    <Dock column sticky aria-label={t('booking.summary.title')}>
      {rows}
      {note}
      <TotalRow>
        {totalBlock}
        {action(false)}
      </TotalRow>
    </Dock>
  )
}
