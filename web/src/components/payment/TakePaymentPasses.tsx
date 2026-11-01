import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { TicketIcon } from 'src/components/icons/icons'

import { AppliedList, AppliedRow, PassTile, Section } from './TakePayment.styles'

import type { DeskPassTiles } from './useDeskPassTiles'

// G-V10: the bookings a tap has already covered, each with its way back.
export const CoveredBookings = ({ pass }: { pass: DeskPassTiles }) => {
  const { t } = useTranslation()
  if (pass.covered.length === 0) return null
  return (
    <Section>
      <Typography variant="subtitle1">{t('takePayment.pass.covered')}</Typography>
      <AppliedList>
        {pass.covered.map(({ bookingId, place, passName, uses }) => (
          <AppliedRow key={bookingId}>
            <div className="grow">
              <Typography variant="subtitle1" component="span" className="tnum">
                {place}
              </Typography>
              <Typography variant="caption" component="span" className="tnum">
                {t('takePayment.pass.coveredCaption', { name: passName, uses: t('holdings.uses', { count: uses }) })}
              </Typography>
            </div>
            <Button
              variant="text"
              size="small"
              disabled={pass.busy}
              onClick={() => {
                pass.returnUses(bookingId)
              }}
            >
              {t('holdings.returnUses.title')}
            </Button>
          </AppliedRow>
        ))}
      </AppliedList>
    </Section>
  )
}

// G-V10: one tile per pass and booking, above the methods. A tap applies it.
export const PassTiles = ({ pass }: { pass: DeskPassTiles }) => {
  const { t } = useTranslation()
  if (pass.tiles.length === 0) return null
  return (
    <Section>
      <Typography variant="subtitle1">{t('takePayment.pass.title')}</Typography>
      {pass.tiles.map((tile) => (
        <PassTile
          key={`${tile.bookingId}|${tile.offer.passId}`}
          disabled={pass.busy}
          onClick={() => {
            pass.applyTile(tile)
          }}
        >
          <TicketIcon />
          <span className="grow">
            <Typography variant="subtitle1" component="span">
              {[tile.offer.name, tile.place].filter(Boolean).join(' · ')}
            </Typography>
            <Typography variant="caption" component="span" className="tnum">
              {t('takePayment.pass.caption', {
                remaining: tile.offer.remaining,
                granted: tile.offer.usesGranted,
                uses: tile.offer.usesNeeded,
              })}
            </Typography>
          </span>
        </PassTile>
      ))}
    </Section>
  )
}
