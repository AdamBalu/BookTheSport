import { useTranslation } from 'react-i18next'

import { wholeUnits } from './creditSettings.schema'

// A minor-unit amount as a field shows it at rest: "1 000", edited bare.
export const useAmountText = () => {
  const { i18n } = useTranslation()
  const format = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 })
  return (minor: number) => format.format(wholeUnits(minor))
}
