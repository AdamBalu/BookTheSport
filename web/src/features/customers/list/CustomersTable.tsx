import { useTranslation } from 'react-i18next'
import { generatePath } from 'react-router'
import { Typography } from '@mui/material'

import { CUSTOMER_ROUTE } from 'src/app/routes'
import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { HitBadges } from 'src/components/customer-search/HitBadges'
import { useHitBadges } from 'src/components/customer-search/useHitBadges'
import { RowLink, TableFrame } from 'src/components/DataTable.styles'
import { ChevronRightIcon } from 'src/components/icons/icons'
import { ListRowLink, ListSurface } from 'src/components/ListSurface.styles'
import { useSheetLayout } from 'src/components/surface/useSheetLayout'
import { formatCustomerNumber } from 'src/utils/customerNumber'
import { addDays, centreToday, formatLocalDate } from 'src/utils/localTime'
import { formatPhone } from 'src/utils/phone'

import { CardCredit, CardLines, Table } from './CustomersListView.styles'

import type { CustomerRowDto } from 'src/api/model'

const NONE = '—'

// "Dnes", "Včera", "28. 10." this year, "4. 10. 2025" before it.
const useVisitLabel = () => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const today = centreToday(timezone)
  return (date: string | null) => {
    if (date === null) return NONE
    if (date === today) return t('customersList.visit.today')
    if (date === addDays(today, -1)) return t('customersList.visit.yesterday')
    return formatLocalDate(date, i18n.language, date.slice(0, 4) !== today.slice(0, 4))
  }
}

const useContactLine = () => {
  const { t } = useTranslation()
  return (row: CustomerRowDto) =>
    row.phoneE164
      ? formatPhone(row.phoneE164)
      : (row.email ?? t('customers.hit.number', { number: formatCustomerNumber(row.customerNumber) }))
}

// G-KC6's phone frame: who with one contact and, with Kredit on, the credit; a row opens the card.
const CustomerCards = ({ rows, busy }: { rows: CustomerRowDto[]; busy: boolean }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const contact = useContactLine()
  const { credit } = useCentreModules()
  return (
    <ListSurface aria-label={t('customers.title')} aria-busy={busy}>
      {rows.map((row) => (
        <ListRowLink key={row.id} to={generatePath(CUSTOMER_ROUTE, { customerId: row.id })}>
          <CardLines>
            <Typography variant="subtitle1" component="span">
              {`${row.firstName} ${row.lastName}`}
            </Typography>
            <Typography variant="caption" component="span" className="tnum">
              {contact(row)}
            </Typography>
          </CardLines>
          {credit && (
            <CardCredit variant="subtitle1" component="span">
              {money(row.creditMinor)}
            </CardCredit>
          )}
          <ChevronRightIcon />
        </ListRowLink>
      ))}
    </ListSurface>
  )
}

// The table of screen-admin-customers (G-KC6): who with one contact, the badges, the credit, the last visit and the
// bookings ever confirmed, each money and booking column only with its module on; a row opens the card. On a phone, the
// list of the phone frame.
export const CustomersTable = ({ rows, busy }: { rows: CustomerRowDto[]; busy: boolean }) => {
  const { t } = useTranslation()
  const badgesOf = useHitBadges()
  const visit = useVisitLabel()
  const money = useMoney()
  const contact = useContactLine()
  const { credit, reservations } = useCentreModules()
  if (useSheetLayout()) return <CustomerCards rows={rows} busy={busy} />
  return (
    <TableFrame>
      <Table aria-label={t('customers.title')} aria-busy={busy}>
        <thead>
          <tr>
            <th scope="col">{t('customersList.column.customer')}</th>
            <th scope="col">{t('customersList.column.groups')}</th>
            {credit && (
              <th scope="col" className="num">
                {t('customersList.column.credit')}
              </th>
            )}
            <th scope="col">{t('customersList.column.lastVisit')}</th>
            {reservations && (
              <th scope="col" className="num">
                {t('customersList.column.bookings')}
              </th>
            )}
            <th aria-hidden />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const badges = badgesOf(row)
            return (
              <tr key={row.id}>
                <td>
                  <RowLink to={generatePath(CUSTOMER_ROUTE, { customerId: row.id })}>
                    {`${row.firstName} ${row.lastName}`}
                  </RowLink>
                  <Typography variant="caption" component="p">
                    {contact(row)}
                  </Typography>
                </td>
                <td>
                  {badges.length > 0 ? (
                    <HitBadges badges={badges} />
                  ) : (
                    <Typography variant="caption">{NONE}</Typography>
                  )}
                </td>
                {credit && <td className="num">{money(row.creditMinor)}</td>}
                <td>{visit(row.lastVisitDate)}</td>
                {reservations && <td className="num">{row.bookingCount}</td>}
                <td className="chevron" aria-hidden>
                  <ChevronRightIcon />
                </td>
              </tr>
            )
          })}
        </tbody>
      </Table>
    </TableFrame>
  )
}
