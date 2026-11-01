import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuItem, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { useCheckInGetArrivals } from 'src/api/endpoints/check-in/check-in'
import { mockupTokens } from 'src/app/tokens'
import { Button } from 'src/components/Button'
import { CheckInDialog } from 'src/components/check-in/CheckInDialog'
import { CheckIcon, ChevronDownIcon } from 'src/components/icons/icons'
import { ListMenu, ListMenuHead } from 'src/components/ListMenu.styles'
import { formatMinute } from 'src/utils/localTime'

const Grow = styled('span')({ flex: 1, minWidth: 0 })

// G-K14: "Check-in 18:00" for one booking today, "Check-in" with today's bookings to pick from for several, nothing
// without a booking today or under "Vypnuto" (the arrivals answer says so). Opens the shared dialog.
export const CheckInAction = ({ customerId }: { customerId: string }) => {
  const { t } = useTranslation()
  const arrivals = useCheckInGetArrivals({ customerProfileId: customerId }, { query: { retry: false } })
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [bookingId, setBookingId] = useState<string | null>(null)
  const items = arrivals.data?.items ?? []
  const [only] = items
  const dialog = (
    <CheckInDialog
      bookingId={bookingId}
      onClose={() => {
        setBookingId(null)
      }}
    />
  )
  if (!only) return dialog
  if (items.length === 1)
    return (
      <>
        <Button
          size="small"
          startIcon={<CheckIcon />}
          onClick={() => {
            setBookingId(only.bookingId)
          }}
        >
          {t('checkIn.card.one', { time: formatMinute(only.startMinute) })}
        </Button>
        {dialog}
      </>
    )
  return (
    <>
      <Button
        size="small"
        startIcon={<CheckIcon />}
        endIcon={<ChevronDownIcon />}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={(event) => {
          setAnchor(event.currentTarget)
        }}
      >
        {t('checkIn.card.many')}
      </Button>
      <ListMenu
        menuWidth={mockupTokens.checkIn.cardMenuWidth}
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => {
          setAnchor(null)
        }}
      >
        <ListMenuHead role="none">
          <Typography variant="caption" component="p">
            {t('checkIn.card.menu')}
          </Typography>
        </ListMenuHead>
        {items.map((item) => (
          <MenuItem
            key={item.bookingId}
            onClick={() => {
              setAnchor(null)
              setBookingId(item.bookingId)
            }}
          >
            <Grow className="tnum">
              {t('checkIn.card.row', {
                time: formatMinute(item.startMinute),
                activity: item.activityName,
                resource: item.resourceName,
              })}
            </Grow>
            {item.checkedIn && (
              <Typography variant="caption" component="span">
                {t('checkIn.card.done')}
              </Typography>
            )}
          </MenuItem>
        ))}
      </ListMenu>
      {dialog}
    </>
  )
}
