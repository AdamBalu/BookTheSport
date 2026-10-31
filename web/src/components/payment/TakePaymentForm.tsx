import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { MoneyLine } from 'src/components/booking-fees/FeeDialogParts.styles'
import { CaptionError } from 'src/components/CaptionError'
import { Card, Check, HiddenInput } from 'src/components/form/SelectableCard.styles'
import { Grid2 } from 'src/components/Grid2'
import { CheckIcon } from 'src/components/icons/icons'
import { formatBookingDay } from 'src/utils/bookingFormat'
import { formatMinute, wallClock } from 'src/utils/localTime'
import { currencySymbol } from 'src/utils/money'

import { AmountField } from './AmountField'
import { DESK_TENDER_TILES } from './deskTenders'
import { Section, TileLine } from './TakePayment.styles'
import { dueKey } from './takePaymentDraft'

import type { TakePayment } from './useTakePayment'
import type { DeskDueItemDto, DeskPaymentPreviewTenderDto } from 'src/api/model'

const useItemCopy = () => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const when = ({ startsAt, resourceName }: DeskDueItemDto) => {
    if (startsAt === null) return null
    const clock = wallClock(startsAt, timezone)
    return `${formatBookingDay(clock.date, i18n.language)} · ${[formatMinute(clock.minute), resourceName].filter(Boolean).join(' ')}`
  }
  return (item: DeskDueItemDto) => {
    if (item.kind === 'fee') return { title: t('takePayment.item.fee'), caption: when(item) }
    return {
      title: when(item) ?? t('takePayment.item.other'),
      caption: item.activityName === null ? null : t('takePayment.item.charge', { activity: item.activityName }),
    }
  }
}

export const TakePaymentSkeleton = () => (
  <Section aria-hidden>
    <Skeleton variant="rounded" height={72} />
    <Skeleton variant="rounded" height={72} />
  </Section>
)

const signed = (minor: number, money: (value: number) => string) => `${minor < 0 ? '−' : '+'}${money(Math.abs(minor))}`

type CashFiguresProps = { row: DeskPaymentPreviewTenderDto | null; money: (minor: number) => string }

// "Vrátit" and any rounding are the preview's, never worked out here (XC-8).
const CashFigures = ({ row, money }: CashFiguresProps) => {
  const { t } = useTranslation()
  if (row === null) return null
  return (
    <>
      {row.changeMinor !== null && (
        <MoneyLine>
          <Typography variant="subtitle1" component="span">
            {t('takePayment.change')}
          </Typography>
          <Typography variant="figure" className="tnum">
            {money(row.changeMinor)}
          </Typography>
        </MoneyLine>
      )}
      {row.roundingMinor !== 0 && (
        <Typography variant="caption" component="p">
          {t('takePayment.rounded', { amount: signed(row.roundingMinor, money) })}
        </Typography>
      )}
    </>
  )
}

// G-P3: what is due, each item tickable; the methods as tiles, either or both; an amount per method.
export const TakePaymentForm = ({ pay }: { pay: TakePayment }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const itemCopy = useItemCopy()
  const { currency } = useCentre()
  const unit = currencySymbol(currency, i18n.language)
  const several = pay.tenders.length > 1
  const label = (labelKey: string) => (several ? t(labelKey) : t('takePayment.amount'))
  return (
    <>
      <Section>
        <Typography variant="subtitle1">{t('takePayment.toPay')}</Typography>
        {pay.items.map((item) => {
          const key = dueKey(item)
          const copy = itemCopy(item)
          return (
            <Card key={key} flat>
              <HiddenInput
                type="checkbox"
                checked={pay.isChecked(key)}
                onChange={() => {
                  pay.toggleItem(key)
                }}
              />
              <TileLine>
                <span className="grow">
                  <Typography variant="subtitle1" component="span" className="tnum">
                    {copy.title}
                  </Typography>
                  {copy.caption && (
                    <Typography variant="caption" component="span" className="tnum">
                      {copy.caption}
                    </Typography>
                  )}
                </span>
                <Typography variant="subtitle1" component="span" className="tnum">
                  {money(item.outstandingMinor)}
                </Typography>
              </TileLine>
              <Check round aria-hidden>
                <CheckIcon />
              </Check>
            </Card>
          )
        })}
      </Section>
      <Section>
        <Typography variant="subtitle1">{t('takePayment.method')}</Typography>
        <Grid2>
          {DESK_TENDER_TILES.map(({ tender, icon: Icon, labelKey }) => (
            <Card key={tender}>
              <HiddenInput
                type="checkbox"
                checked={pay.isPicked(tender)}
                onChange={() => {
                  pay.toggleTender(tender)
                }}
              />
              <TileLine>
                <Icon />
                <Typography variant="subtitle1" component="span" className="grow">
                  {t(labelKey)}
                </Typography>
              </TileLine>
              <Check round aria-hidden>
                <CheckIcon />
              </Check>
            </Card>
          ))}
        </Grid2>
      </Section>
      {DESK_TENDER_TILES.filter(({ tender }) => pay.isPicked(tender)).map(
        ({ tender, labelKey, captionKey, takesTendered }) => {
          const amount = (
            <AmountField
              label={label(labelKey)}
              value={pay.amountText(tender)}
              unit={unit}
              invalid={pay.above}
              onChange={(text) => {
                pay.editAmount(tender, text)
              }}
            />
          )
          return (
            <Section key={tender}>
              {takesTendered ? (
                <Grid2>
                  {amount}
                  <AmountField
                    label={t('takePayment.tendered')}
                    value={pay.tendered}
                    unit={unit}
                    invalid={pay.tooLittle}
                    onChange={pay.setTendered}
                  />
                </Grid2>
              ) : (
                amount
              )}
              {takesTendered && <CashFigures row={pay.previewOf(tender)} money={money} />}
              {captionKey && (
                <Typography variant="caption" component="p">
                  {t(captionKey)}
                </Typography>
              )}
            </Section>
          )
        },
      )}
      {pay.above && <CaptionError>{t('takePayment.above')}</CaptionError>}
      {pay.tooLittle && <CaptionError>{t('takePayment.tooLittle')}</CaptionError>}
      {pay.previewFailed && <CaptionError>{t('takePayment.previewFailed')}</CaptionError>}
      {pay.restMinor > 0 && pay.tenders.length > 0 && (
        <MoneyLine>
          <span className="muted">{t('takePayment.rest')}</span>
          <Typography variant="subtitle1" component="span" className="tnum">
            {money(pay.restMinor)}
          </Typography>
        </MoneyLine>
      )}
    </>
  )
}
