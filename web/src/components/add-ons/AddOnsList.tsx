import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { ChoiceText } from 'src/components/form/ChoiceCards.styles'
import { Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { CheckIcon } from 'src/components/icons/icons'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { Stepper } from 'src/components/Stepper'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { AddOnCard, AddOnStack, AddOnToggle, Amount, Quantity } from './AddOnsList.styles'

import type { ReactNode } from 'react'
import type { BookingLineDto, HeldAddOnDto } from 'src/api/model'

// An add-on on offer; `note` follows its price in the caption (the desk's "jen na recepci").
export type AddOnItem = HeldAddOnDto & { note?: string }

type AddOnsListProps = {
  title: string
  addOns: AddOnItem[]
  value: Record<string, number>
  lines: Pick<BookingLineDto, 'addOnId' | 'amountMinor'>[]
  max: number
  onChange: (value: Record<string, number>) => void
  children?: ReactNode
}

// One court's add-ons on offer for this activity (checkout G17, online ones; per booking, §18.3: "Doplňky · Kurt 2"
// when the order has several courts; the desk's new booking G-R18, desk-only ones too): a tap adds or removes one; a per-booking add-on, once chosen,
// gets a quantity stepper. Each amount is the quote's line, or the unit price before it is quoted. `children` lead the
// list (the note about an add-on that stopped being offered).
export const AddOnsList = ({ title, addOns, value, lines, max, onChange, children }: AddOnsListProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const headingId = useId()
  const set = (addOnId: string, quantity: number) => {
    onChange({ ...value, [addOnId]: quantity })
  }
  return (
    <AddOnStack as="section" aria-labelledby={headingId}>
      <Typography id={headingId} variant="subtitle1" component="h2">
        {title}
      </Typography>
      <AddOnStack>
        {children}
        {addOns.map((addOn) => {
          const quantity = value[addOn.addOnId] ?? 0
          const line = quantity > 0 ? lines.find((entry) => entry.addOnId === addOn.addOnId) : undefined
          const perBooking = addOn.unit === 'per_booking'
          return (
            <AddOnCard key={addOn.addOnId}>
              <AddOnToggle>
                <HiddenInput
                  type="checkbox"
                  checked={quantity > 0}
                  onChange={(event) => {
                    set(addOn.addOnId, event.target.checked ? 1 : 0)
                  }}
                />
                <ChoiceText>
                  <Typography variant="subtitle1" component="span">
                    {addOn.name}
                  </Typography>
                  <Typography variant="caption">
                    {[
                      t(perBooking ? 'checkout.perBooking' : 'checkout.perHour', { price: money(addOn.priceMinor) }),
                      addOn.note,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Typography>
                </ChoiceText>
                <Amount>
                  <NumberGlide value={line?.amountMinor ?? addOn.priceMinor} format={money} step={MINOR_PER_MAJOR} />
                </Amount>
                <Check round aria-hidden>
                  <CheckIcon />
                </Check>
              </AddOnToggle>
              {perBooking && quantity > 0 && (
                <Stepper
                  value={quantity}
                  min={1}
                  max={max}
                  onChange={(next) => {
                    set(addOn.addOnId, next)
                  }}
                  label={addOn.name}
                  fewerLabel={t('checkout.fewer', { name: addOn.name })}
                  moreLabel={t('checkout.more', { name: addOn.name })}
                >
                  <Quantity aria-live="polite">{t('checkout.quantity', { count: quantity })}</Quantity>
                </Stepper>
              )}
            </AddOnCard>
          )
        })}
      </AddOnStack>
    </AddOnStack>
  )
}
