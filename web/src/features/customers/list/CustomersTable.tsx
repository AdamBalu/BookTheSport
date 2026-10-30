import { useTranslation } from 'react-i18next'
import { generatePath } from 'react-router'
import { Typography } from '@mui/material'

import { CUSTOMER_ROUTE } from 'src/app/routes'
import { useCentre } from 'src/centre/useCentre'
import { HitBadges } from 'src/components/customer-search/HitBadges'
import { useHitBadges } from 'src/components/customer-search/useHitBadges'
import { TableFrame } from 'src/components/DataTable.styles'
import { ChevronRightIcon } from 'src/components/icons/icons'
import { formatCustomerNumber } from 'src/utils/customerNumber'
import { addDays, centreToday, formatLocalDate } from 'src/utils/localTime'
import { formatPhone } from 'src/utils/phone'

import { RowLink, Table } from './CustomersListView.styles'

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

// The table of screen-admin-customers (D5: no Kredit column): who with one contact, the badges, the last visit and
// the bookings ever confirmed; a row opens the card.
export const CustomersTable = ({ rows, busy }: { rows: CustomerRowDto[]; busy: boolean }) => {
  const { t } = useTranslation()
  const badgesOf = useHitBadges()
  const visit = useVisitLabel()
  return (
    <TableFrame>
      <Table aria-label={t('customers.title')} aria-busy={busy}>
        <thead>
          <tr>
            <th scope="col">{t('customersList.column.customer')}</th>
            <th scope="col">{t('customersList.column.groups')}</th>
            <th scope="col">{t('customersList.column.lastVisit')}</th>
            <th scope="col" className="num">
              {t('customersList.column.bookings')}
            </th>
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
                    {row.phoneE164
                      ? formatPhone(row.phoneE164)
                      : (row.email ?? t('customers.hit.number', { number: formatCustomerNumber(row.customerNumber) }))}
                  </Typography>
                </td>
                <td>
                  {badges.length > 0 ? (
                    <HitBadges badges={badges} />
                  ) : (
                    <Typography variant="caption">{NONE}</Typography>
                  )}
                </td>
                <td>{visit(row.lastVisitDate)}</td>
                <td className="num">{row.bookingCount}</td>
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
