import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'
import { useCentreModules } from 'src/centre/useCentre'
import { NotFoundView } from 'src/components/NotFoundView'
import { PageLoader } from 'src/components/PageLoader'

import type { ReactNode } from 'react'

// "Kredit" with the module off stays only for someone still owing for a booking, who needs its pay buttons (design §9.3).
// A failed read goes on to the page, which has its own error, rather than calling a place that may be there "not found".
export const RequireWallet = ({ children }: { children: ReactNode }) => {
  const { credit, reservations } = useCentreModules()
  const wallet = useWalletGetWallet({ query: { enabled: !credit && reservations } })
  if (credit) return <>{children}</>
  if (!reservations) return <NotFoundView />
  if (wallet.isPending) return <PageLoader />
  return wallet.isError || wallet.data.debtMinor > 0 ? <>{children}</> : <NotFoundView />
}
