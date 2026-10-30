import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { SecondaryButton } from 'src/components/AppDialog.styles'
import { ArrowRightIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'

import { Block } from '../detail/BookingPanel.styles'

// G-R20: what move mode asks for, and the way out (Esc too).
export const MoveNote = ({ onCancel }: { onCancel: () => void }) => {
  const { t } = useTranslation()
  return (
    <Block>
      <Notice tone="accent" role="status">
        <ArrowRightIcon />
        <div className="grow">
          <Typography variant="subtitle1">{t('receptionBooking.move.pick')}</Typography>
          <Typography variant="caption" component="p">
            {t('receptionBooking.move.pickCaption')}
          </Typography>
        </div>
      </Notice>
      <SecondaryButton size="small" fullWidth onClick={onCancel}>
        {t('receptionBooking.move.cancel')}
      </SecondaryButton>
    </Block>
  )
}
