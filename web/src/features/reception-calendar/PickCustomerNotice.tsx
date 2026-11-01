import { useTranslation } from 'react-i18next'
import { styled } from '@mui/material/styles'

import { Button } from 'src/components/Button'
import { CalendarIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'

// Mockup .bk-note.info align-items:center.
const Line = styled(Notice)({ alignItems: 'center', '& > .grow': { flex: 1, minWidth: 0 } })

// G-R26: the line above the grid while a customer is preselected.
export const PickCustomerNotice = ({ name, onCancel }: { name: string; onCancel: () => void }) => {
  const { t } = useTranslation()
  return (
    <Line tone="accent" role="status">
      <CalendarIcon />
      <span className="grow">{t('receptionBooking.pick.line', { name })}</span>
      <Button variant="text" size="small" onClick={onCancel}>
        {t('common.action.cancel')}
      </Button>
    </Line>
  )
}
