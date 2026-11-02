import { useTranslation } from 'react-i18next'

import { useCentreModules } from 'src/centre/useCentre'

// What a block stops: online booking and sale. With Rezervace off only the sale is left to name.
export const useBlockCopy = () => {
  const { t } = useTranslation()
  const { reservations } = useCentreModules()
  return reservations
    ? {
        menu: t('customerCard.menu.block'),
        title: t('customerCard.block.title'),
        note: t('customerCard.block.note'),
        banner: t('customerCard.blocked.title'),
        blocked: t('customerCard.toast.blocked'),
        unblocked: t('customerCard.toast.unblocked'),
      }
    : {
        menu: t('customerCard.menu.blockSales'),
        title: t('customerCard.block.titleSales'),
        note: t('customerCard.block.noteSales'),
        banner: t('customerCard.blocked.titleSales'),
        blocked: t('customerCard.toast.blockedSales'),
        unblocked: t('customerCard.toast.unblockedSales'),
      }
}
