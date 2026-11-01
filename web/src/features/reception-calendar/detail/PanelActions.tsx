import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { SecondaryButton } from 'src/components/AppDialog.styles'
import { usePanelCopy } from 'src/components/booking-fees/usePanelCopy'
import { Button } from 'src/components/Button'
import { ChevronRightIcon, LockIcon } from 'src/components/icons/icons'
import { ListRow, ListRowButton, ListSurface } from 'src/components/ListSurface.styles'

import { type ActionHandlers, type BookingAction, bookingActions } from './bookingActions'
import { ActionItem, ActionText, Block } from './BookingPanel.styles'

import type { ReceptionBookingDto } from 'src/api/model'

type PanelActionsProps = { booking: ReceptionBookingDto; handlers: ActionHandlers }

// The action row and list (G-R19, G-R21, G-R22): what cannot be done now stays visible, locked, with why.
export const PanelActions = ({ booking, handlers }: PanelActionsProps) => {
  const { t } = useTranslation()
  const copy = usePanelCopy()
  const visible = bookingActions.filter((action) => action.visible(booking))
  if (visible.length === 0) return null
  const viewOf = (action: BookingAction) => action.view(booking, copy, t)
  const listed = visible.filter((action) => action.variant === 'list')
  return (
    <Block>
      {visible
        .filter((action) => action.variant !== 'list')
        .map((action) => {
          const view = viewOf(action)
          const Icon = action.icon
          const primary = action.variant === 'primary'
          const ActionButton = primary ? Button : SecondaryButton
          return (
            <ActionItem key={action.key}>
              <ActionButton
                size={primary ? undefined : 'small'}
                fullWidth
                startIcon={Icon && <Icon />}
                disabled={view.disabled}
                onClick={() => {
                  action.onSelect(handlers)
                }}
              >
                {view.label}
              </ActionButton>
              {view.caption && (
                <Typography variant="caption" component="p">
                  {view.caption}
                </Typography>
              )}
            </ActionItem>
          )
        })}
      {listed.length > 0 && (
        <ListSurface>
          {listed.map((action) => {
            const view = viewOf(action)
            const text = (
              <ActionText>
                <Typography
                  variant="subtitle1"
                  component="span"
                  color={view.disabled ? 'textSecondary' : action.danger ? 'error' : 'textPrimary'}
                >
                  {view.label}
                </Typography>
                {view.caption && (
                  <Typography variant="caption" component="span">
                    {view.caption}
                  </Typography>
                )}
              </ActionText>
            )
            return view.disabled ? (
              <ListRow key={action.key} aria-disabled>
                {text}
                <LockIcon color="disabled" />
              </ListRow>
            ) : (
              <ListRowButton
                key={action.key}
                onClick={() => {
                  action.onSelect(handlers)
                }}
              >
                {text}
                <ChevronRightIcon />
              </ListRowButton>
            )
          })}
        </ListSurface>
      )}
    </Block>
  )
}
