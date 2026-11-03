import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { MoneyLine, Rule } from 'src/components/booking-fees/FeeDialogParts.styles'
import { FieldFrame } from 'src/components/form/FieldFrame'
import { BenefitCardIcon } from 'src/components/icons/icons'
import { NumberGlide } from 'src/components/motion/NumberGlide'
import { AppSelect } from 'src/components/select/AppSelect'
import { Stepper } from 'src/components/Stepper'

import { FlatStack, RowHead, StepperOnFlat, StepperValue } from './CheckInPanel.styles'

import type { BenefitCards, CardCourt, CardGroup } from './useBenefitCards'

const usedLabelKey = (cards: number, declared: number) =>
  declared > 0 && cards <= declared ? 'checkIn.benefit.used' : 'checkIn.benefit.usedOnly'

const CourtStepper = ({ court, showCourt, cards }: { court: CardCourt; showCourt: boolean; cards: BenefitCards }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const declared = court.entry.cardsDeclared
  return (
    <>
      {showCourt && <Typography variant="subtitle1">{court.entry.resourceName}</Typography>}
      <StepperOnFlat>
        <Stepper
          value={court.cards}
          min={0}
          max={court.offer.maxCards}
          onChange={(value) => {
            cards.setCards(court, value)
          }}
          label={t('checkIn.benefit.group', { resource: court.entry.resourceName })}
          fewerLabel={t('checkIn.benefit.fewer')}
          moreLabel={t('checkIn.benefit.more')}
        >
          <StepperValue variant="subtitle1" className="tnum">
            {t(usedLabelKey(court.cards, declared), { used: court.cards, declared })}
          </StepperValue>
        </Stepper>
      </StepperOnFlat>
      {court.cards > declared && declared > 0 && (
        <Typography variant="caption" component="p">
          {t('checkIn.benefit.declared', { count: declared })}
        </Typography>
      )}
      {court.cards === 0 && (
        <Typography variant="caption" component="p">
          {t('checkIn.benefit.none')}
        </Typography>
      )}
      <MoneyLine>
        <span className="muted">{t('checkIn.benefit.remainder')}</span>
        <Typography variant="subtitle1" component="span" className="tnum">
          <NumberGlide value={court.option?.remainderMinor ?? 0} format={money} />
        </Typography>
      </MoneyLine>
    </>
  )
}

const GroupHead = ({ group }: { group: CardGroup }) => {
  const { t } = useTranslation()
  return (
    <RowHead>
      <BenefitCardIcon />
      <div className="grow">
        <Typography variant="subtitle1" className="tnum">
          {group.declared > 0
            ? t('checkIn.benefit.verify', { cards: group.declared, provider: group.providerName })
            : t('checkIn.benefit.verifyAdded', { provider: group.providerName })}
        </Typography>
        <Typography variant="caption" component="p">
          {t('checkIn.benefit.documents')}
        </Typography>
      </div>
    </RowHead>
  )
}

const ProviderPick = ({ picking, cards }: { picking: NonNullable<CardGroup['picking']>; cards: BenefitCards }) => {
  const { t } = useTranslation()
  return (
    <FieldFrame label={t('checkIn.benefit.card')}>
      <AppSelect
        label={t('checkIn.benefit.provider')}
        sheetTitle={t('checkIn.benefit.provider')}
        placeholder={t('checkIn.benefit.pick')}
        field
        icon={<BenefitCardIcon />}
        value={picking.providerId}
        options={picking.entry.offers.map((offer) => ({
          value: offer.providerId,
          label: offer.providerName,
          caption: t('receptionBooking.new.minutes', { count: offer.minutesPerCard }),
        }))}
        onChange={(providerId) => {
          cards.pickProvider(picking.entry.bookingId, providerId)
        }}
      />
    </FieldFrame>
  )
}

// G-B9 to G-B11: "Ověřte 2× MultiSport" with one stepper per court of this check-in, each with what is left of its price.
export const BenefitCardsBlock = ({ cards }: { cards: BenefitCards }) => {
  const { t } = useTranslation()
  return cards.groups.map((group) => (
    <FlatStack key={group.key}>
      {group.picking ? <ProviderPick picking={group.picking} cards={cards} /> : <GroupHead group={group} />}
      {group.courts.map((court, index) => (
        <Fragment key={court.entry.bookingId}>
          {index > 0 && <Rule />}
          <CourtStepper court={court} showCourt={cards.showCourts} cards={cards} />
        </Fragment>
      ))}
      {group.picking && group.courts.length > 0 && (
        <Typography variant="caption" component="p">
          {t('checkIn.benefit.documents')}
        </Typography>
      )}
    </FlatStack>
  ))
}
