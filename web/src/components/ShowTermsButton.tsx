import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@mui/material'
import { styled } from '@mui/material/styles'

import { TermsDialog } from './TermsDialog'

const ShowTerms = styled(Button)({ alignSelf: 'flex-start' })

// "Zobrazit podmínky" under a terms consent card, opening the text in a dialog (design §5).
export const ShowTermsButton = () => {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <ShowTerms
        variant="text"
        size="small"
        onClick={() => {
          setOpen(true)
        }}
      >
        {t('account.complete.showTerms')}
      </ShowTerms>
      {open && (
        <TermsDialog
          onClose={() => {
            setOpen(false)
          }}
        />
      )}
    </>
  )
}
