import { useMyHoldingsGetMine } from 'src/api/endpoints/holdings/holdings'
import { useCentre, useCentreModules } from 'src/centre/useCentre'

// "Permanentky" is there when the centre has something of the kind on offer, or this customer holds one, past or present:
// what they hold never goes with the catalogue. Their holdings are asked only where the centre alone doesn't settle it;
// `known` is false until then, so that the tab comes with the page rather than after it. With no pass or membership on
// offer and none held, the only thing here is vouchers, and every name for this place says so (`vouchersOnly`). With both
// modules off the place isn't there, whatever someone holds, and nothing is asked.
export const usePassesTab = () => {
  const { passes, memberships, vouchers } = useCentre().offers
  const onOffer = passes || memberships || vouchers
  const sellsPasses = passes || memberships
  const modules = useCentreModules()
  const moduleOn = modules.passes || modules.vouchers
  const holdings = useMyHoldingsGetMine({ query: { enabled: moduleOn && !sellsPasses } })
  const holdsPasses = holdings.data !== undefined && holdings.data.passes.length + holdings.data.memberships.length > 0
  const held = holdsPasses || (holdings.data !== undefined && holdings.data.vouchers.length > 0)
  return {
    shown: moduleOn && (onOffer || held),
    known: !moduleOn || onOffer || !holdings.isPending,
    failed: moduleOn && !onOffer && holdings.isError,
    vouchersOnly: !sellsPasses && !holdsPasses,
  }
}
