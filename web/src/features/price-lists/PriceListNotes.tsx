import { Trans, useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { AdminNote } from 'src/components/AdminNote'
import { InfoIcon } from 'src/components/icons/icons'

// The two notes under the preview, as drawn; the first keeps only its general sentence (D1).
export const PriceListNotes = () => {
  const { t } = useTranslation()
  return (
    <>
      <AdminNote tone="accent">
        <InfoIcon />
        <Typography variant="inherit" component="p">
          <Trans i18nKey="priceLists.notes.lowest" components={{ b: <b /> }} />
        </Typography>
      </AdminNote>
      <AdminNote tone="accent">
        <InfoIcon />
        <Typography variant="inherit" component="p">
          {t('priceLists.notes.slots')}
        </Typography>
      </AdminNote>
    </>
  )
}
