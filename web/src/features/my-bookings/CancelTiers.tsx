import { useTranslation } from 'react-i18next'

import { tierThreshold } from 'src/utils/bookingFormat'

import { TiersTable } from './CancelSheet.styles'
import { useBookingCopy } from './useBookingCopy'

import type { CancellationPreviewDto } from 'src/api/model'

// The policy as the sheet's table shows it: free before the largest threshold, each tier, the no-show; "· teď" marks
// the tier that applies now.
export const CancelTiers = ({ preview }: { preview: CancellationPreviewDto }) => {
  const { t } = useTranslation()
  const copy = useBookingCopy()
  const tiers = [...preview.tiers].sort((a, b) => b.beforeStartMinutes - a.beforeStartMinutes)
  const [largest] = tiers
  if (!largest) return null
  const threshold = (minutes: number) => copy.duration(tierThreshold(minutes))
  const rows = [
    {
      label: t('myBookings.tiers.before', { threshold: threshold(largest.beforeStartMinutes) }),
      fee: t('myBookings.tiers.free'),
      current: !tiers.some((tier) => tier.current),
    },
    ...tiers.map((tier) => ({
      label: t('myBookings.tiers.lessThan', { threshold: threshold(tier.beforeStartMinutes) }),
      fee: copy.fee(tier.feeKind, tier.feeValue),
      current: tier.current,
    })),
    {
      label: t('myBookings.tiers.noShow'),
      fee: copy.fee(preview.noShow.feeKind, preview.noShow.feeValue),
      current: false,
    },
  ]
  return (
    <TiersTable>
      <thead>
        <tr>
          <th>{t('myBookings.tiers.when')}</th>
          <th className="num">{t('myBookings.tiers.fee')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ label, fee, current }) => (
          <tr key={label} className={current ? 'now' : undefined}>
            <td>{current ? t('myBookings.tiers.now', { label }) : label}</td>
            <td className="num">{fee}</td>
          </tr>
        ))}
      </tbody>
    </TiersTable>
  )
}
