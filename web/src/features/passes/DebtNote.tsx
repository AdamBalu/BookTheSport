import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

import { WALLET_ROUTE } from 'src/app/routes'
import { useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { ResumeNote } from 'src/components/payment/Checkout.styles'

// G-V5, G-V6: nothing can be bought online while money is owed (BKG-13), and the way to it is the wallet's debt. With
// Kredit and Rezervace both off there is no wallet page, so the note stands alone.
export const DebtNote = ({ debtMinor }: { debtMinor: number }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { credit, reservations } = useCentreModules()
  return (
    <Notice tone="caution" role="status">
      <InfoIcon />
      <ResumeNote>
        <span>{t('passes.checkout.blockedDebt')}</span>
        {(credit || reservations) && (
          <span>
            <Button variant="text" size="small" component={Link} to={WALLET_ROUTE}>
              {t('passes.debt.action', { amount: money(debtMinor) })}
            </Button>
          </span>
        )}
      </ResumeNote>
    </Notice>
  )
}
