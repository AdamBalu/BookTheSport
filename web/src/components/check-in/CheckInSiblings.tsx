import { useTranslation } from 'react-i18next'
import { Checkbox, Typography } from '@mui/material'

import { CheckIcon } from 'src/components/icons/icons'
import { StatusBadge } from 'src/components/StatusBadge'

import { SiblingLabel, SiblingLine, TickBox, TightStack } from './CheckInPanel.styles'

import type { CheckInSiblingDto } from 'src/api/model'

type CheckInSiblingsProps = {
  siblings: readonly CheckInSiblingDto[]
  // The result can still be checked in: its allowed courts are offered, else they are only listed.
  offering: boolean
  unticked: ReadonlySet<string>
  onToggle: (bookingId: string) => void
}

// G-K9: the order's other courts at the same start, pre-ticked; one already checked in says so.
export const CheckInSiblings = ({ siblings, offering, unticked, onToggle }: CheckInSiblingsProps) => {
  const { t } = useTranslation()
  const rows = siblings.filter((sibling) => (offering && sibling.allowed) || sibling.status === 'checked_in')
  if (rows.length === 0) return null
  return (
    <TightStack>
      {rows.map((sibling) =>
        sibling.status === 'checked_in' ? (
          <SiblingLine key={sibling.bookingId}>
            <StatusBadge tone="done" aria-label={t('checkIn.panel.done')}>
              <CheckIcon />
            </StatusBadge>
            <Typography variant="body1">
              {t('checkIn.panel.siblingDone', { resource: sibling.resourceName })}
            </Typography>
          </SiblingLine>
        ) : (
          <SiblingLabel key={sibling.bookingId}>
            <Checkbox
              disableRipple
              checked={!unticked.has(sibling.bookingId)}
              icon={<TickBox on={false} />}
              checkedIcon={
                <TickBox on>
                  <CheckIcon />
                </TickBox>
              }
              onChange={() => {
                onToggle(sibling.bookingId)
              }}
            />
            <Typography variant="subtitle1" component="span" className="grow">
              {t('checkIn.panel.also', { resource: sibling.resourceName })}
            </Typography>
          </SiblingLabel>
        ),
      )}
    </TightStack>
  )
}
