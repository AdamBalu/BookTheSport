import { Typography } from '@mui/material'

import { useCentreModules } from 'src/centre/useCentre'
import { MembershipIcon } from 'src/components/icons/icons'
import { useProductCopy } from 'src/components/product-sale/useProductCopy'

import { HoldingMenu } from './HoldingMenu'
import { HoldingFigure, HoldingItem, HoldingText } from './Holdings.styles'
import { useCardCopy } from './useCardCopy'

import type { HoldingDialog } from './holdingDialog'
import type { HoldingMembershipDto } from 'src/api/model'

type HoldingMembershipRowProps = { membership: HoldingMembershipDto; onDialog: (dialog: HoldingDialog) => void }

// G-V9: the membership, what it gives, and how long; with Permanentky off, nothing to do with it.
export const HoldingMembershipRow = ({ membership, onDialog }: HoldingMembershipRowProps) => {
  const { t, date } = useCardCopy()
  const { perks } = useProductCopy()
  const { passes: moduleOn } = useCentreModules()
  const until = t('holdings.until', { date: date(membership.endsOn) })
  const perksLine = perks(membership.horizonDays, membership.freeMinutes)
  return (
    <HoldingItem>
      <MembershipIcon />
      <HoldingText>
        <div>
          <Typography variant="subtitle1">{membership.name}</Typography>
          {perksLine !== '' && (
            <Typography variant="caption" component="p" className="tnum">
              {perksLine}
            </Typography>
          )}
        </div>
      </HoldingText>
      <HoldingFigure>
        {membership.state === 'upcoming' ? t('holdings.from', { date: date(membership.startsOn) }) : until}
      </HoldingFigure>
      {moduleOn && (
        <HoldingMenu
          name={membership.name}
          imported={membership.importedVoidable}
          onVoid={() => {
            onDialog({
              kind: 'void',
              target: {
                kind: 'membership',
                id: membership.id,
                line: `${membership.name} · ${until}`,
                imported: membership.importedVoidable,
              },
            })
          }}
        />
      )}
    </HoldingItem>
  )
}
