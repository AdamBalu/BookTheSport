import { useEffect, useEffectEvent, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { Frame, Header, Surface } from 'src/components/AppDialog.styles'
import { CloseIcon } from 'src/components/icons/icons'

import { CheckInPanel } from './CheckInPanel'
import { useCheckInLookup } from './useCheckInLookup'

type CheckInDialogProps = { bookingId: string | null; onClose: () => void }

const Lookup = ({ bookingId }: { bookingId: string }) => {
  const lookup = useCheckInLookup()
  const load = useEffectEvent(() => {
    lookup.open({ bookingId })
  })
  useEffect(() => {
    load()
  }, [])
  return <CheckInPanel lookup={lookup} />
}

// G-K14: the result in a dialog, for check-in without a code from the calendar and the customer card; read fresh every
// time it opens. It keeps its booking through the closing fade.
export const CheckInDialog = ({ bookingId, onClose }: CheckInDialogProps) => {
  const { t } = useTranslation()
  const titleId = useId()
  const [shown, setShown] = useState(bookingId)
  if (bookingId !== null && bookingId !== shown) setShown(bookingId)
  return (
    <Frame
      open={bookingId !== null}
      onClose={onClose}
      aria-labelledby={titleId}
      fullWidth
      paperWidth={mockupTokens.checkIn.dialogWidth}
      slotProps={{
        transition: {
          onExited: () => {
            setShown(null)
          },
        },
      }}
    >
      <Surface as="div">
        <Header>
          <Typography id={titleId} variant="h2" component="h2">
            {t('checkIn.title')}
          </Typography>
          <IconButton aria-label={t('common.action.close')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        </Header>
        {shown && <Lookup key={shown} bookingId={shown} />}
      </Surface>
    </Frame>
  )
}
