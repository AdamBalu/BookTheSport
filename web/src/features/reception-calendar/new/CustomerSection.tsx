import { type Control, Controller, type UseFormSetValue, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Button } from 'src/components/Button'
import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { SearchIcon, UserIcon } from 'src/components/icons/icons'

import { EMPTY_WALK_IN, type NewBookingValues } from './newBooking.schema'
import { StartButton } from './NewBookingDialog.styles'
import { PickedCustomer } from './PickedCustomer'
import { WalkInFields } from './WalkInFields'

import type { PickedCustomer as Picked } from 'src/components/customer-search/useCustomerSearch'

// D7: six rows in the dialog's picker, without the full-list link (leaving the dialog would lose the booking).
const PICKER_LIMIT = 6

type CustomerSectionProps = { control: Control<NewBookingValues>; setValue: UseFormSetValue<NewBookingValues> }

// For whom (§2.3): "Zákazník" with the picker (CustomerSearchField pick mode) or the picked customer, and "Walk-in bez
// účtu" (D4, G-R14), from which "Hledat zákazníka" leads back.
export const CustomerSection = ({ control, setValue }: CustomerSectionProps) => {
  const { t } = useTranslation()
  const walkIn = useWatch({ control, name: 'walkIn' }) !== null
  const pick = (customer: Picked | null) => {
    setValue('walkIn', null)
    setValue('customer', customer, { shouldValidate: customer !== null })
  }

  if (walkIn)
    return (
      <>
        <WalkInFields control={control} onPick={pick} />
        <StartButton>
          <Button
            variant="text"
            size="small"
            startIcon={<SearchIcon />}
            onClick={() => {
              pick(null)
            }}
          >
            {t('receptionBooking.new.searchCustomer')}
          </Button>
        </StartButton>
      </>
    )

  return (
    <Controller
      name="customer"
      control={control}
      render={({ field, fieldState }) => (
        <FieldFrame label={t('receptionBooking.new.customer')} error={fieldState.error?.message}>
          {field.value ? (
            <PickedCustomer
              customer={field.value}
              onRemove={() => {
                pick(null)
              }}
            />
          ) : (
            <CustomerSearchField mode="pick" limit={PICKER_LIMIT} onPick={pick} />
          )}
          <StartButton>
            <Button
              variant="text"
              size="small"
              startIcon={<UserIcon />}
              onClick={() => {
                setValue('customer', null)
                setValue('walkIn', EMPTY_WALK_IN)
              }}
            >
              {t('receptionBooking.new.walkIn')}
            </Button>
          </StartButton>
        </FieldFrame>
      )}
    />
  )
}
