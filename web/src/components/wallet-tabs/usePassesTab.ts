import { useMyHoldingsGetMine } from 'src/api/endpoints/holdings/holdings'
import { useCentre } from 'src/centre/useCentre'

// "Permanentky" is there when the centre has something of the kind on offer, or this customer holds one, past or present:
// what they hold never goes with the catalogue. Their holdings are asked only where the centre alone doesn't settle it;
// `known` is false until then, so that the tab comes with the page rather than after it.
export const usePassesTab = () => {
  const { passes, memberships, vouchers } = useCentre().offers
  const onOffer = passes || memberships || vouchers
  const holdings = useMyHoldingsGetMine({ query: { enabled: !onOffer } })
  const held =
    holdings.data !== undefined &&
    holdings.data.passes.length + holdings.data.memberships.length + holdings.data.vouchers.length > 0
  return { shown: onOffer || held, known: onOffer || !holdings.isPending, failed: !onOffer && holdings.isError }
}
