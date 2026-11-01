import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { Button } from 'src/components/Button'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { CardCount, CardsHead, Figure, SummaryRow, SummaryRows } from 'src/components/payment/Checkout.styles'
import { AppSelect } from 'src/components/select/AppSelect'
import { StackCard } from 'src/components/StackCard'
import { Stepper } from 'src/components/Stepper'

import type { BenefitCardsReqDto, BookingBenefitOfferDto, BookingBenefitPriceDto, HeldOrderDto } from 'src/api/model'

type BenefitCardsFieldProps = {
  order: HeldOrderDto
  offers: BookingBenefitOfferDto[]
  chosen: BenefitCardsReqDto
  benefit: BookingBenefitPriceDto | null
  onChange: (cards: BenefitCardsReqDto) => void
  onPick: (offer: BookingBenefitOfferDto) => void
  onLeave?: () => void
}

// G-B3, G-B6, G-B7: the provider's dropdown when there are several, one number of cards for the order from 1 to the
// maximum, and how the quote splits it over the courts. `onLeave`: where the ordinary tiles can come back.
export const BenefitCardsField = ({
  order,
  offers,
  chosen,
  benefit,
  onChange,
  onPick,
  onLeave,
}: BenefitCardsFieldProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const offer = offers.find(({ providerId }) => providerId === chosen.providerId)
  const max = benefit?.providerId === chosen.providerId ? benefit.maxCards : (offer?.maxCards ?? chosen.cards)
  const courtName = (resourceId: string) =>
    order.bookings.find(({ resource }) => resource.id === resourceId)?.resource.name ?? ''
  return (
    <StackCard>
      {offers.length > 1 && (
        <FieldFrame label={t('checkout.benefit.provider')}>
          <AppSelect
            field
            onSurface
            label={t('checkout.benefit.provider')}
            sheetTitle={t('checkout.benefit.provider')}
            value={chosen.providerId}
            options={offers.map(({ providerId, providerName, minutesPerCard }) => ({
              value: providerId,
              label: providerName,
              caption: t('checkout.benefit.providerCaption', { minutes: minutesPerCard }),
            }))}
            onChange={(providerId) => {
              const picked = offers.find((candidate) => candidate.providerId === providerId)
              if (picked) onPick(picked)
            }}
          />
        </FieldFrame>
      )}
      <CardsHead>
        <Typography variant="subtitle1" component="p">
          {t('checkout.benefit.howMany')}
        </Typography>
        {onLeave && (
          <Button variant="text" size="small" onClick={onLeave}>
            {t('checkout.benefit.leave')}
          </Button>
        )}
      </CardsHead>
      <Stepper
        value={chosen.cards}
        min={1}
        max={max}
        onChange={(cards) => {
          onChange({ ...chosen, cards })
        }}
        label={t('checkout.benefit.count')}
        fewerLabel={t('checkout.benefit.fewer')}
        moreLabel={t('checkout.benefit.more')}
      >
        <CardCount aria-live="polite">{t('checkout.benefit.cards', { count: chosen.cards })}</CardCount>
      </Stepper>
      {benefit && benefit.courts.length > 1 && (
        <SummaryRows>
          {benefit.courts.map(({ resourceId, cards, remainderMinor }) => (
            <SummaryRow key={resourceId}>
              <span>
                {t('checkout.benefit.court', {
                  resource: courtName(resourceId),
                  cards: t('checkout.benefit.cards', { count: cards }),
                })}
              </span>
              <Figure>{t('checkout.benefit.courtRemainder', { price: money(remainderMinor) })}</Figure>
            </SummaryRow>
          ))}
        </SummaryRows>
      )}
      <Typography variant="caption" component="p">
        {t('checkout.benefit.bring')}
      </Typography>
    </StackCard>
  )
}
