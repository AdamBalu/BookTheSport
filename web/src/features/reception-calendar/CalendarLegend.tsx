import { useTranslation } from 'react-i18next'

import { useCurrencySign } from 'src/centre/useMoney'
import { AlertIcon } from 'src/components/icons/icons'

import { Legend } from './ReceptionCalendarView.styles'

// What the block colours and marks mean (CAL-7, G-B13); held and flagged blocks are the gap frames' two marks; the copy
// is gender-neutral (D11).
export const CalendarLegend = () => {
  const { t } = useTranslation()
  const currencySign = useCurrencySign()
  return (
    <Legend aria-label={t('receptionCalendar.legend.label')}>
      <li className="paid">
        <i />
        {t('receptionCalendar.legend.paid')}
      </li>
      <li className="unpaid">
        <i />
        {t('receptionCalendar.legend.unpaid')} <b>{currencySign}</b>
      </li>
      <li className="benefit">
        <i />
        {t('receptionCalendar.legend.benefit')} <b>{t('receptionCalendar.mark.benefit')}</b>
      </li>
      <li className="checkedIn">
        <i />
        {t('receptionCalendar.legend.checkedIn')} <b>{t('receptionCalendar.mark.checkedIn')}</b>
      </li>
      <li className="noShow">
        <i />
        {t('receptionCalendar.legend.noShow')}
      </li>
      <li className="held">
        <i />
        {t('receptionCalendar.legend.held')}
      </li>
      <li className="flagged">
        <i />
        {t('receptionCalendar.legend.flagged')} <AlertIcon />
      </li>
      <li className="past">
        <i />
        {t('receptionCalendar.legend.past')}
      </li>
      <li className="closed">
        <i />
        {t('receptionCalendar.legend.closed')}
      </li>
    </Legend>
  )
}
