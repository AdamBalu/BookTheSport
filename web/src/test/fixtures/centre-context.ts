import type { CentreContextDto, CentreLookDto } from 'src/api/model'

// Mirrors the api seed (api/prisma/seed/site.seed.ts) and the palette the api derives from it: jih keeps the base
// accent and has a logo, sever has its own yellow accent and the Outfit · Inter pair.
export const jihCentre: CentreContextDto = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  slug: 'jih',
  name: 'Sportcentrum Jih',
  status: 'active',
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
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
      accentStrong: '#FFFFFD',
      accentInk: '#FAD400',
      secondary: '#1D4ED8',
      onSecondary: '#FFFFFF',
    },
  },
}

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
