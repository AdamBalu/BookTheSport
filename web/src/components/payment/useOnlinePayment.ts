import { useWalletGetWallet } from 'src/api/endpoints/credit/credit'

// Whether this customer can pay online at this centre at all: an active gateway, the company's data, a contact. An
// activity's own switch and a staff block answer on the attempt (usePayOnline). Asked only where it decides something.
export const useOnlinePayment = (wanted: boolean) => {
  const wallet = useWalletGetWallet({ query: { enabled: wanted, retry: false } })
  return wanted && wallet.data?.topUp.online === true
}
