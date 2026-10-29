import type { CentreContextDto } from 'src/api/model'

// Mirrors the api seed (api/prisma/seed/centres.seed.ts): jih keeps the base design, sever has its own brand.
export const jihCentre: CentreContextDto = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  slug: 'jih',
  name: 'Sportcentrum Jih',
  status: 'active',
  currency: 'CZK',
  defaultLanguage: 'cs',
  timezone: 'Europe/Prague',
  brand: { accent: '#0F7C6E', secondary: '#14202B', tertiary: null },
}

export const severCentre: CentreContextDto = {
  ...jihCentre,
  id: 'a1b2c3d4-0000-4000-8000-000000000002',
  slug: 'sever',
  name: 'Sportcentrum Sever',
  currency: 'EUR',
  defaultLanguage: 'en',
  timezone: 'Europe/Bratislava',
  brand: { accent: '#1D4ED8', secondary: '#0E141A', tertiary: null },
}
