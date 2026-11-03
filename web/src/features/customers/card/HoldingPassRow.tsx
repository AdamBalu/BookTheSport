import { Typography } from '@mui/material'

import { hasStaffRole } from 'src/auth/staffRole'
import { useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { TicketIcon } from 'src/components/icons/icons'

import { HoldingMenu } from './HoldingMenu'
import { AllowanceLine, HoldingFigure, HoldingItem, HoldingText } from './Holdings.styles'
import { useCardCopy } from './useCardCopy'

import type { HoldingDialog } from './holdingDialog'
import type { CustomerCardDto, HoldingPassDto } from 'src/api/model'

type HoldingPassRowProps = { card: CustomerCardDto; pass: HoldingPassDto; onDialog: (dialog: HoldingDialog) => void }

// G-V9: one bookable service reads as a figure at the row's end; several, or one that can't be booked, as lines, with
// "Odečíst vstup" where the use is drawn at the desk. A pass from a membership goes with the membership, so it has no
// "Vrátit a zrušit" of its own. With Permanentky off it still says what is left, and nothing here would be answered.
export const HoldingPassRow = ({ card, pass, onDialog }: HoldingPassRowProps) => {
  const { t, date } = useCardCopy()
  const { passes: moduleOn } = useCentreModules()
  const admin = card.viewer.role !== null && hasStaffRole(card.viewer.role, 'centre_admin')
  const upcoming = pass.state === 'upcoming'
  const [only] = pass.allowances
  const single = pass.allowances.length === 1 && only?.bookable === true ? only : null
  const remaining = pass.allowances.reduce((sum, row) => sum + row.remaining, 0)
  const granted = pass.allowances.reduce((sum, row) => sum + row.usesGranted, 0)
  return (
    <HoldingItem>
      <TicketIcon />
      <HoldingText>
        <div>
          <Typography variant="subtitle1">{pass.name}</Typography>
          {upcoming ? (
            <Typography variant="caption" component="p" className="tnum">
              {t('holdings.startsOn', { date: date(pass.validFrom) })}
            </Typography>
          ) : (
            pass.validUntil && (
              <Typography variant="caption" component="p" className="tnum">
                {t('holdings.validUntil', { date: date(pass.validUntil) })}
              </Typography>
            )
          )}
        </div>
        {!single &&
          pass.allowances.map((allowance) => {
            const drawable = moduleOn && !upcoming && !allowance.bookable && allowance.remaining > 0
            return (
              <AllowanceLine key={allowance.id} action={drawable}>
                <span className="grow">{allowance.activityName}</span>
                <span className="end">
                  {drawable && (
                    <Button
                      variant="text"
                      size="small"
                      onClick={() => {
                        onDialog({ kind: 'draw', pass, allowance })
                      }}
                    >
                      {t('holdings.draw.title')}
                    </Button>
                  )}
                  <HoldingFigure>
                    {t('holdings.remainingOf', { remaining: allowance.remaining, granted: allowance.usesGranted })}
                  </HoldingFigure>
                </span>
              </AllowanceLine>
            )
          })}
      </HoldingText>
      {single && (
        <HoldingFigure>
          {t('holdings.remainingOfUses', { remaining: single.remaining, granted: single.usesGranted })}
        </HoldingFigure>
      )}
      {moduleOn && (
        <HoldingMenu
          name={pass.name}
          imported={pass.importedVoidable}
          onVoid={
            (pass.refundable || pass.importedVoidable) && !pass.fromMembership
              ? () => {
                  onDialog({
                    kind: 'void',
                    target: {
                      kind: 'pass',
                      id: pass.id,
                      line: t('holdings.void.passLine', { name: pass.name, remaining, granted }),
                      imported: pass.importedVoidable,
                    },
                  })
                }
              : undefined
          }
          onAdjust={
            admin
              ? () => {
                  onDialog({ kind: 'adjust', pass })
                }
              : undefined
          }
        />
      )}
    </HoldingItem>
  )
}
