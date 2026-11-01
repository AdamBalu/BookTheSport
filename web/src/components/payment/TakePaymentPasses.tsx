import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { BusyLoader } from 'src/components/BusyLoader'
import { Button } from 'src/components/Button'
import { TicketIcon } from 'src/components/icons/icons'
import { useBusyControl } from 'src/components/useBusyControl'

import { AppliedList, AppliedRow, PassTile, Section } from './TakePayment.styles'

import type { DeskPassTiles } from './useDeskPassTiles'
import type { ReactNode } from 'react'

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
              loading={pass.returning(bookingId)}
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

type PassTileButtonProps = { applying: boolean; disabled: boolean; onApply: () => void; children: ReactNode }

const PassTileButton = ({ applying, disabled, onApply, children }: PassTileButtonProps) => {
  const { showLoader, busyProps } = useBusyControl(applying, onApply)
  return (
    <PassTile disabled={disabled && !applying && !showLoader} {...busyProps}>
      {children}
      {showLoader && <BusyLoader size="buttonSmall" />}
    </PassTile>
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
        <PassTileButton
          key={`${tile.bookingId}|${tile.offer.passId}`}
          applying={pass.applying(tile)}
          disabled={pass.busy}
          onApply={() => {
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
        </PassTileButton>
      ))}
    </Section>
  )
}
