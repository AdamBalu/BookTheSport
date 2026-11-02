import { Trans, useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Typography } from '@mui/material'

import { MY_BOOKINGS_ROUTE } from 'src/app/routes'
import { useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { AlertIcon } from 'src/components/icons/icons'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { formatMoney } from 'src/utils/money'

import { BlockedRow, BlockerLine, BlockerNotice } from './DeleteAccountDialog.styles'
import { Grow } from './ProfileView.styles'

import type { ErasureBlocker, ErasureCentreDto } from 'src/api/model'

const BlockerText = ({ centre, blocker }: { centre: ErasureCentreDto; blocker: ErasureBlocker }) => {
  const { i18n } = useTranslation()
  if (blocker === 'upcoming_booking')
    return (
      <Trans
        i18nKey="account.data.blocker.upcoming"
        values={{ bookings: centre.upcomingBookings }}
        components={{ n: <span className="tnum" /> }}
      />
    )
  if (blocker === 'pending_payment') return <Trans i18nKey="account.data.blocker.pendingPayment" />
  if (blocker === 'credit')
    return (
      <Trans
        i18nKey={centre.payoutAllowed ? 'account.data.blocker.creditPayout' : 'account.data.blocker.credit'}
        values={{ amount: formatMoney(centre.creditMinor, centre.currency, i18n.language) }}
        components={{ b: <b className="tnum" /> }}
      />
    )
  if (blocker === 'pass')
    return (
      <Trans
        i18nKey="account.data.blocker.pass"
        values={{ amount: formatMoney(centre.passMinor, centre.currency, i18n.language) }}
        components={{ b: <b /> }}
      />
    )
  return (
    <Trans
      i18nKey="account.data.blocker.debt"
      values={{ amount: formatMoney(centre.debtMinor, centre.currency, i18n.language) }}
      components={{ b: <b /> }}
    />
  )
}

const MyBookingsLink = () => {
  const { t } = useTranslation()
  const { reservations } = useCentreModules()
  if (!reservations) return null
  return (
    <Button component={Link} to={MY_BOOKINGS_ROUTE} variant="text" size="small">
      {t('account.data.myBookings')}
    </Button>
  )
}

// This centre's blockers, one note each (G-D1): only the bookings have something to do on this site.
export const CentreBlockers = ({ centre }: { centre: ErasureCentreDto }) =>
  centre.blockers.map((blocker) => (
    <BlockerNotice key={blocker} tone="caution">
      <AlertIcon />
      <span>
        <BlockerText centre={centre} blocker={blocker} />
      </span>
      {blocker === 'upcoming_booking' && <MyBookingsLink />}
    </BlockerNotice>
  ))

const CentreName = ({ centre }: { centre: ErasureCentreDto }) => {
  const { t } = useTranslation()
  return (
    <>
      <Typography variant="subtitle1" component="p">
        {centre.centreName}
      </Typography>
      {centre.current && (
        <Typography variant="caption" component="p">
          {t('account.data.thisCentre')}
        </Typography>
      )}
    </>
  )
}

// The centres "Smazat všude" reaches (G-D1). Another centre's row has its name and no link: the preview knows only that.
export const CentreList = ({ centres }: { centres: ErasureCentreDto[] }) => (
  <ListSurface>
    {centres.map((centre) =>
      centre.blockers.length === 0 ? (
        <ListRow key={centre.centreName}>
          <Grow>
            <CentreName centre={centre} />
          </Grow>
        </ListRow>
      ) : (
        <BlockedRow key={centre.centreName}>
          <AlertIcon />
          <Grow>
            <CentreName centre={centre} />
            {centre.blockers.map((blocker) => (
              <BlockerLine key={blocker}>
                <BlockerText centre={centre} blocker={blocker} />
              </BlockerLine>
            ))}
            {centre.current && centre.blockers.includes('upcoming_booking') && <MyBookingsLink />}
          </Grow>
        </BlockedRow>
      ),
    )}
  </ListSurface>
)
