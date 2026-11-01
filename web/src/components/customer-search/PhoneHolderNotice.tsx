import { useTranslation } from 'react-i18next'

import { Button } from 'src/components/Button'
import { InfoIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'

import { type PickedCustomer, useCustomerSearch } from './useCustomerSearch'

type PhoneHolderNoticeProps = { phone: string; actionLabel: string; onPick: (customer: PickedCustomer) => void }

// While a new profile's phone is typed: the centre's profile that already has it (an exact phone hit of the search,
// which parses a local number in the centre's region), with the action that takes that profile instead (G-Q4, G-R14).
// Only the answer to the phone as typed names anyone: the previous phone's hits stay on hand while a new one settles.
export const PhoneHolderNotice = ({ phone, actionLabel, onPick }: PhoneHolderNoticeProps) => {
  const { t } = useTranslation()
  const { search, answered } = useCustomerSearch(phone)
  const holder = answered ? search.data?.items.find((hit) => hit.exact && hit.matchedBy === 'phone') : undefined
  if (!holder) return null
  return (
    <Notice tone="accent">
      <InfoIcon />
      <span>{t('customers.new.phoneTaken', { name: `${holder.firstName} ${holder.lastName}` })}</span>
      <Button
        variant="text"
        size="small"
        onClick={() => {
          onPick(holder)
        }}
      >
        {actionLabel}
      </Button>
    </Notice>
  )
}
