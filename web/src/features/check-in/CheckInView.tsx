import { useEffect, useEffectEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { Card, Typography, useMediaQuery } from '@mui/material'

import { useCheckInGetArrivals } from 'src/api/endpoints/check-in/check-in'
import { ADMIN_BOOKING_RULES_ROUTE } from 'src/app/routes'
import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { Button } from 'src/components/Button'
import { CheckInPanel } from 'src/components/check-in/CheckInPanel'
import { PanelCard } from 'src/components/check-in/CheckInPanel.styles'
import { leavesCardRemainder } from 'src/components/check-in/leavesCardRemainder'
import { useCheckInLookup } from 'src/components/check-in/useCheckInLookup'
import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { CloseIcon, ListIcon, ScanIcon } from 'src/components/icons/icons'
import { PillChip } from 'src/components/PillChip.styles'
import { QrScanner } from 'src/components/qr-scan/QrScanner'
import { StateIcon } from 'src/components/StateIcon'
import { apiErrorCode } from 'src/utils/apiError'

import { ArrivalsList } from './arrivals/ArrivalsList'
import { UnresolvedCards } from './arrivals/UnresolvedCards'
import { CheckInSheet } from './CheckInSheet'
import { Columns, ListColumn, OffArea, OffBody, ResultColumn, ScanColumn } from './CheckInView.styles'
import { useDeskScanner } from './useDeskScanner'

import type { PickedCustomer } from 'src/components/customer-search/useCustomerSearch'

const ARRIVALS_REFRESH_MS = 30_000
const SEARCH_LIMIT = 6
const BOOKING_PARAM = 'booking'

const OffScreen = () => {
  const { t } = useTranslation()
  const staff = useMe().data?.staff
  return (
    <OffArea>
      <Card>
        <OffBody>
          <StateIcon>
            <ScanIcon />
          </StateIcon>
          <Typography variant="subtitle1">{t('checkIn.off.title')}</Typography>
          {staff && hasStaffRole(staff.role, 'centre_admin') && (
            <Button
              variant="text"
              size="small"
              component={Link}
              to={ADMIN_BOOKING_RULES_ROUTE}
              startIcon={<ListIcon />}
            >
              {t('nav.bookingRules')}
            </Button>
          )}
        </OffBody>
      </Card>
    </OffArea>
  )
}

// screen-reception-check-in: the camera, the search and the arrivals on the left, the result beside them; at phone width
// the result is a sheet over the page, which holds the scanner back. A code, from the camera or a scanner at the desk,
// goes straight to the lookup; the code itself never enters the URL, only the open booking's id does.
export const CheckInView = () => {
  const { t } = useTranslation()
  const [search, setSearch] = useSearchParams()
  const wide = useMediaQuery(`(min-width: ${px(mockupTokens.checkIn.twoColumns)})`, { noSsr: true })
  const [picked, setPicked] = useState<PickedCustomer | null>(null)
  const setBookingParam = (bookingId: string | null) => {
    setSearch(bookingId === null ? {} : { [BOOKING_PARAM]: bookingId }, { replace: true })
  }
  const lookup = useCheckInLookup({
    onOpened: setBookingParam,
    onCleared: () => {
      setBookingParam(null)
    },
  })
  const arrivals = useCheckInGetArrivals(picked ? { customerProfileId: picked.id } : undefined, {
    query: { refetchInterval: ARRIVALS_REFRESH_MS, refetchOnWindowFocus: true, retry: false },
  })

  const openFromUrl = useEffectEvent((bookingId: string) => {
    lookup.open({ bookingId })
  })
  const [initialBooking] = useState(() => search.get(BOOKING_PARAM))
  useEffect(() => {
    if (initialBooking) openFromUrl(initialBooking)
  }, [initialBooking])

  const { result } = lookup
  const sheetOpen = !wide && result.kind !== 'idle'
  // A remainder keeps the sheet open after "Odbavit" (G-B9): the queue goes on, the next code takes its place.
  const awaitsNextCode = result.kind === 'view' && result.acted && leavesCardRemainder(result.view)
  const scannerPaused = sheetOpen && result.kind !== 'unknown' && !awaitsNextCode
  // A desk scan's characters landed in the search: a fresh field drops them and keeps the focus.
  const [searchResets, setSearchResets] = useState(0)
  useDeskScanner({
    paused: scannerPaused,
    onRead: () => {
      if (document.activeElement instanceof HTMLInputElement) setSearchResets((count) => count + 1)
    },
    onCode: (qr) => {
      lookup.open({ qr })
    },
  })

  if (result.kind === 'off' || apiErrorCode(arrivals.error) === 'CHECK_IN_OFF') return <OffScreen />

  const openBookingId = result.kind === 'view' ? result.view.bookingId : null
  const panelDone = wide ? undefined : lookup.clear
  const pickedName = picked ? `${picked.firstName} ${picked.lastName}` : null

  return (
    <Columns>
      <ScanColumn>
        <QrScanner
          caption={t('checkIn.scan.caption')}
          paused={scannerPaused}
          onCode={(qr) => {
            lookup.open({ qr })
          }}
        />
      </ScanColumn>
      <ListColumn>
        <CustomerSearchField
          key={searchResets}
          focusOnMount={searchResets > 0}
          mode="pick"
          limit={SEARCH_LIMIT}
          placeholder={t('checkIn.search.placeholder')}
          allowNew={false}
          onPage
          clearOnPick
          onPick={setPicked}
        />
        {picked && pickedName && (
          <div>
            <PillChip
              aria-label={t('checkIn.arrivals.clear', { name: pickedName })}
              onClick={() => {
                setPicked(null)
              }}
            >
              {pickedName}
              <CloseIcon />
            </PillChip>
          </div>
        )}
        <ArrivalsList
          arrivals={arrivals}
          pickedName={pickedName}
          openBookingId={openBookingId}
          onOpen={(arrival) => {
            lookup.open({ bookingId: arrival.bookingId })
          }}
        />
        <UnresolvedCards
          wide={wide}
          onOpen={(bookingId) => {
            lookup.open({ bookingId })
          }}
        />
      </ListColumn>
      {wide ? (
        <ResultColumn>
          <PanelCard>
            <CheckInPanel lookup={lookup} />
          </PanelCard>
        </ResultColumn>
      ) : (
        <CheckInSheet open={sheetOpen} onClose={lookup.clear} scanThrough={awaitsNextCode}>
          <CheckInPanel lookup={lookup} onDone={panelDone} />
        </CheckInSheet>
      )}
    </Columns>
  )
}
