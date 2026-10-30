import { useTranslation } from 'react-i18next'

import { useCentre } from 'src/centre/useCentre'
import { formatMoney } from 'src/utils/money'

// Prices in the centre currency, written the way the current language writes them.
export const useMoney = () => {
  const { i18n } = useTranslation()
  const { currency } = useCentre()
  return (minor: number) => formatMoney(minor, currency, i18n.language)
}
