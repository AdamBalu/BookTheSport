import { createElement } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { formatLocalDate } from 'src/utils/localTime'

import type { HoldingsDto, ProductDatesDto, ProductKind, ShopProductDto } from 'src/api/model'

const MINUTES_PER_HOUR = 60
const SEPARATOR = ' · '
// As drawn: passes, then memberships, then vouchers.
const KIND_ORDER: readonly ProductKind[] = ['pass', 'membership', 'gift_voucher']

// How the desk writes a product: the list's options and the lines under the chosen one. Every date is the server's.
export const useProductCopy = () => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { currency } = useCentre()
  const { reservations } = useCentreModules()
  const date = (day: string) => formatLocalDate(day, i18n.language, true)
  // Prices, how far ahead and free hours all say what a membership does for bookings: with none, nothing to say.
  const perks = (horizonDays: number | null, freeMinutes: number | null) =>
    !reservations
      ? ''
      : [
          t('holdings.memberPrices'),
          ...(horizonDays === null ? [] : [t('holdings.horizon', { count: horizonDays })]),
          ...(freeMinutes === null
            ? []
            : [
                freeMinutes % MINUTES_PER_HOUR === 0
                  ? t('holdings.freeHours', { count: freeMinutes / MINUTES_PER_HOUR })
                  : t('holdings.freeMinutes', { count: freeMinutes }),
              ]),
        ].join(SEPARATOR)
  const validity = ({ validityMonths, validUntilDate }: ShopProductDto) => {
    if (validUntilDate !== null) return t('productSale.validUntil', { date: date(validUntilDate) })
    return validityMonths === null ? null : t('productSale.validMonths', { count: validityMonths })
  }
  return {
    currency,
    date,
    perks,
    options: (products: readonly ShopProductDto[]) =>
      [...products]
        .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))
        .map((product) => ({
          value: product.id,
          label: product.name,
          fieldLabel: [product.name, money(product.priceMinor)].join(SEPARATOR),
          group: t(`productSale.group.${product.kind}`),
          adornment: createElement(Typography, { variant: 'caption', className: 'tnum' }, money(product.priceMinor)),
        })),
    // What the chosen product gives, as G-V9 draws it. With a start offered the server has answered for that day and
    // this customer; a voucher has neither, and reads its own validity.
    lines: (product: ShopProductDto, holdings: HoldingsDto | null, chosen: ProductDatesDto | null) => {
      const chosenDates =
        chosen === null
          ? null
          : chosen.endsOn === null
            ? t('productSale.startsOn', { date: date(chosen.startsOn) })
            : t('productSale.membershipDates', { from: date(chosen.startsOn), to: date(chosen.endsOn) })
      if (product.kind === 'membership') {
        if (chosenDates !== null) return [chosenDates, perks(product.horizonDays, product.freeMinutes)].filter(Boolean)
        const running = holdings?.memberships
          .filter(
            ({ groupName, state }) =>
              groupName === product.grantsGroupName && (state === 'active' || state === 'upcoming'),
          )
          .map(({ endsOn }) => endsOn)
          .sort()
          .at(-1)
        const dates =
          running !== undefined
            ? t('productSale.followsMembership', { date: date(running), count: product.periodMonths ?? 0 })
            : product.startsOnIfBought !== null && product.endsOnIfBought !== null
              ? t('productSale.membershipDates', {
                  from: date(product.startsOnIfBought),
                  to: date(product.endsOnIfBought),
                })
              : null
        return [dates, perks(product.horizonDays, product.freeMinutes)].filter((line) => line !== null && line !== '')
      }
      const items = product.items
        .map(({ uses, activityName }) => `${String(uses)}× ${activityName.toLocaleLowerCase(i18n.language)}`)
        .join(', ')
      return [items, chosenDates ?? validity(product)].filter((line) => line !== null && line !== '')
    },
  }
}
