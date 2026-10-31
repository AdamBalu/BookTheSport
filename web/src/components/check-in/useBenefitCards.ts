import { useState } from 'react'

import type {
  BenefitOptionDto,
  CheckInBenefitCardDto,
  CheckInBenefitCardsDto,
  CheckInBenefitOfferDto,
  CheckInViewDto,
} from 'src/api/model'

type CardPick = { providerId: string | null; cards: number }

export type CardCourt = {
  entry: CheckInBenefitCardsDto
  offer: CheckInBenefitOfferDto
  cards: number
  option: BenefitOptionDto | null
}

// One outlined block: the cards of one provider over the courts in the action, or a card being added with its dropdown.
export type CardGroup = {
  key: string
  providerName: string | null
  declared: number
  picking: { entry: CheckInBenefitCardsDto; providerId: string | null } | null
  courts: readonly CardCourt[]
}

export type BenefitCards = ReturnType<typeof useBenefitCards>

const ADDED_CARDS = 1
const NO_PICKS: Readonly<Record<string, CardPick>> = {}

const courtOf = (entry: CheckInBenefitCardsDto, offer: CheckInBenefitOfferDto, wanted: number): CardCourt => {
  const cards = Math.min(wanted, offer.maxCards)
  return { entry, offer, cards, option: offer.options.find((option) => option.cards === cards) ?? null }
}

const addToGroup = (groups: Map<string, CardGroup>, court: CardCourt, providerName: string) => {
  const key = court.offer.providerId
  const group = groups.get(key) ?? { key, providerName, declared: 0, picking: null, courts: [] }
  groups.set(key, {
    ...group,
    declared: group.declared + court.entry.cardsDeclared,
    courts: [...group.courts, court],
  })
}

// What the desk has chosen so far (benefit-cards design §2.5). `actionIds` are the booking and the ticked courts this
// "Odbavit" would check in. Every figure is one of the view's options, so a tap needs no request and the client computes
// nothing (XC-8). A newer version of the booking, an undo among them, starts over at the declared cards.
export const useBenefitCards = (view: CheckInViewDto, actionIds: ReadonlySet<string>) => {
  const [state, setState] = useState({ version: view.version, picks: NO_PICKS })
  const picks = state.version === view.version ? state.picks : NO_PICKS
  const write = (bookingId: string, pick: CardPick | null) => {
    const rest = Object.fromEntries(Object.entries(picks).filter(([id]) => id !== bookingId))
    setState({ version: view.version, picks: pick === null ? rest : { ...rest, [bookingId]: pick } })
  }

  const inAction = view.benefitCards.filter((entry) => entry.cardsUsed === null && actionIds.has(entry.bookingId))
  const groups = new Map<string, CardGroup>()
  const closed: CheckInBenefitCardsDto[] = []
  const payload: CheckInBenefitCardDto[] = []

  for (const entry of inAction) {
    const pick = picks[entry.bookingId]
    const [own] = entry.offers
    if (entry.provider !== null && own !== undefined) {
      const court = courtOf(entry, own, pick?.cards ?? entry.cardsDeclared)
      addToGroup(groups, court, entry.provider.name)
      payload.push({ bookingId: entry.bookingId, providerId: own.providerId, cardsUsed: court.cards })
    } else if (pick === undefined) {
      closed.push(entry)
    } else {
      const offer = entry.offers.find((candidate) => candidate.providerId === pick.providerId)
      const court = offer === undefined ? null : courtOf(entry, offer, pick.cards)
      if (court !== null)
        payload.push({ bookingId: entry.bookingId, providerId: court.offer.providerId, cardsUsed: court.cards })
      if (entry.offers.length === 1 && court !== null) addToGroup(groups, court, court.offer.providerName)
      else
        groups.set(`pick:${entry.bookingId}`, {
          key: `pick:${entry.bookingId}`,
          providerName: null,
          declared: 0,
          picking: { entry, providerId: pick.providerId },
          courts: court === null ? [] : [court],
        })
    }
  }

  const scanned = view.benefitCards.find((entry) => entry.bookingId === view.bookingId)

  return {
    groups: [...groups.values()],
    closed,
    payload,
    // The courts are named as soon as this check-in holds more than one with cards.
    showCourts: inAction.length > 1,
    scannedId: view.bookingId,
    confirmed: view.benefitCards.filter((entry) => entry.cardsUsed !== null),
    // The stepper replaces the unpaid row of a card being added (G-B11); a confirmed use says what is left itself (G-B9).
    hidesUnpaid: (picks[view.bookingId]?.providerId ?? null) !== null || (scanned?.cardsUsed ?? null) !== null,
    open: (entry: CheckInBenefitCardsDto) => {
      write(entry.bookingId, {
        providerId: entry.offers.length === 1 ? (entry.offers[0]?.providerId ?? null) : null,
        cards: ADDED_CARDS,
      })
    },
    pickProvider: (bookingId: string, providerId: string) => {
      write(bookingId, { providerId, cards: ADDED_CARDS })
    },
    setCards: (court: CardCourt, cards: number) => {
      const added = court.entry.provider === null
      // Back to 0 takes an added card away again (G-B11).
      write(court.entry.bookingId, added && cards === 0 ? null : { providerId: court.offer.providerId, cards })
    },
  }
}
