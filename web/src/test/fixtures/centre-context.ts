import type { CentreContextDto, CentreLookDto } from 'src/api/model'

// Mirrors the api seed (api/prisma/seed/site.seed.ts) and the palette the api derives from it: jih keeps the base
// accent and has a logo, sever has its own yellow accent and the Outfit · Inter pair.
export const jihCentre: CentreContextDto = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  slug: 'jih',
  name: 'Sportcentrum Jih',
  status: 'active',
  suspended: false,
  prelive: false,
  trial: null,
  paymentsTestMode: false,
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
  offers: {
    passes: true,
    memberships: true,
    vouchers: true,
    voucherCodes: true,
    discountCodes: true,
    racketSport: true,
    documentGroup: true,
  },
  modules: {
    reservations: true,
    passes: true,
    vouchers: true,
    credit: true,
    onlinePayments: true,
    studentStatus: true,
    benefitCards: true,
    checkIn: true,
  },
  look: {
    fontPair: 'manrope',
    logo: { url: '/api/files/d0c00000-0000-4000-8000-000000000001', width: 1024, height: 1024 },
    palette: {
      light: {
        accent: '#0F7C6E',
        onAccent: '#FFFFFF',
        accentTint: '#EEF7F5',
        accentStrong: '#0B5E54',
        accentInk: '#0F7C6E',
        secondary: '#F2C14E',
        onSecondary: '#221A08',
      },
      dark: {
        accent: '#35B3A1',
        onAccent: '#06201C',
        accentTint: '#13302D',
        accentStrong: '#7FD6C8',
        accentInk: '#35B3A1',
        secondary: '#F2C14E',
        onSecondary: '#221A08',
      },
    },
  },
}

// A centre with no products, no vouchers and no codes.
export const vouchersOnlyCentre: CentreContextDto = {
  ...jihCentre,
  offers: {
    passes: false,
    memberships: false,
    vouchers: true,
    voucherCodes: false,
    discountCodes: false,
    racketSport: true,
    documentGroup: false,
  },
}

export const noOffersCentre: CentreContextDto = {
  ...jihCentre,
  offers: {
    passes: false,
    memberships: false,
    vouchers: false,
    voucherCodes: false,
    discountCodes: false,
    racketSport: true,
    documentGroup: false,
  },
}

// Mirrors the seed's stena (api/prisma/seed/stena.seed.ts): no reservations, no credit, no vouchers, no benefit cards.
export const stenaCentre: CentreContextDto = {
  ...jihCentre,
  id: 'a1b2c3d4-0000-4000-8000-000000000006',
  slug: 'stena',
  name: 'Boulder Stěna',
  offers: {
    passes: true,
    memberships: true,
    vouchers: false,
    voucherCodes: false,
    discountCodes: false,
    racketSport: false,
    documentGroup: true,
  },
  modules: { ...jihCentre.modules, reservations: false, vouchers: false, credit: false, benefitCards: false },
}

export const severLook: CentreLookDto = {
  fontPair: 'outfit_inter',
  logo: null,
  palette: {
    light: {
      accent: '#F5D547',
      onAccent: '#201B08',
      accentTint: '#FEFCF2',
      accentStrong: '#887300',
      accentInk: '#867100',
      secondary: '#1D4ED8',
      onSecondary: '#FFFFFF',
    },
    dark: {
      accent: '#FAD400',
      onAccent: '#201B08',
      accentTint: '#404022',
      accentStrong: '#FFE477',
      accentInk: '#FAD400',
      secondary: '#1D4ED8',
      onSecondary: '#FFFFFF',
    },
  },
}

export const preliveCentre: CentreContextDto = { ...jihCentre, status: 'prelive', prelive: true }

const HOUR_MS = 60 * 60 * 1000

// A self-service trial (PLT-5) deleted in `hoursLeft` hours from now; a fresh one has 14 days.
export const trialCentre = (hoursLeft = 14 * 24 - 1): CentreContextDto => ({
  ...jihCentre,
  id: 'a1b2c3d4-0000-4000-8000-0000000000f1',
  slug: 'trial-k7m2qx',
  name: 'Hala Test',
  trial: { expiresAt: new Date(Date.now() + hoursLeft * HOUR_MS).toISOString() },
})

export const severCentre: CentreContextDto = {
  ...jihCentre,
  id: 'a1b2c3d4-0000-4000-8000-000000000002',
  slug: 'sever',
  name: 'Sportcentrum Sever',
  currency: 'EUR',
  defaultLanguage: 'en',
  timezone: 'Europe/Bratislava',
  look: severLook,
}

// Mirrors the seed's suspended zapad (PLT-2): its own terracotta accent, no logo.
export const zapadCentre: CentreContextDto = {
  ...jihCentre,
  id: 'a1b2c3d4-0000-4000-8000-000000000004',
  slug: 'zapad',
  name: 'Sportcentrum Západ',
  status: 'suspended',
  suspended: true,
  prelive: false,
  look: {
    fontPair: 'manrope',
    logo: null,
    palette: {
      light: {
        accent: '#B4532A',
        onAccent: '#FFFFFF',
        accentTint: '#FBF3F0',
        accentStrong: '#8A3F20',
        accentInk: '#B4532A',
        secondary: '#1F2933',
        onSecondary: '#FFFFFF',
      },
      dark: {
        accent: '#D9805A',
        onAccent: '#2A1006',
        accentTint: '#3A2219',
        accentStrong: '#F0B49A',
        accentInk: '#D9805A',
        secondary: '#1F2933',
        onSecondary: '#FFFFFF',
      },
    },
  },
}
