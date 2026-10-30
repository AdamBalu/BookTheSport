import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { ChoiceText } from 'src/components/form/ChoiceCards.styles'
import { Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { CheckIcon, MinusIcon, PlusIcon } from 'src/components/icons/icons'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { MINOR_PER_MAJOR } from 'src/utils/money'

import { AddOnCard, AddOnStack, AddOnToggle, Amount, Quantity, StepButton, StepperRow } from './AddOnsList.styles'
import { Section } from './CheckoutView.styles'

import type { OrderLineDto } from './orders.api'
import type { ReactNode } from 'react'
import type { HeldAddOnDto } from 'src/api/model'

type AddOnsListProps = {
  title: string
  addOns: HeldAddOnDto[]
  value: Record<string, number>
  lines: OrderLineDto[]
  max: number
  onChange: (value: Record<string, number>) => void
  children?: ReactNode
}

// One court's add-ons offered online for this activity (G17; per booking, §18.3: "Doplňky · Kurt 2" when the order has
// several courts): a tap adds or removes one; a per-booking add-on, once chosen,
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
    <Section aria-labelledby={headingId}>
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
                    {t(perBooking ? 'checkout.perBooking' : 'checkout.perHour', { price: money(addOn.priceMinor) })}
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
                <StepperRow>
                  <StepButton
                    size="small"
                    aria-label={t('checkout.fewer', { name: addOn.name })}
                    disabled={quantity <= 1}
                    onClick={() => {
                      set(addOn.addOnId, quantity - 1)
                    }}
                  >
                    <MinusIcon />
                  </StepButton>
                  <Quantity aria-live="polite">{t('checkout.quantity', { count: quantity })}</Quantity>
                  <StepButton
                    size="small"
                    aria-label={t('checkout.more', { name: addOn.name })}
                    disabled={quantity >= max}
                    onClick={() => {
                      set(addOn.addOnId, quantity + 1)
                    }}
                  >
                    <PlusIcon />
                  </StepButton>
                </StepperRow>
              )}
            </AddOnCard>
          )
        })}
      </AddOnStack>
    </Section>
  )
}
