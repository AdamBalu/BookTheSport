import { RouterProvider } from 'react-router/dom'

import { SessionProviders } from 'src/app/providers'

import { platformRouter } from './platformRouter'

import type { Theme } from '@mui/material/styles'
import type { i18n as I18n } from 'i18next'

// The platform console on PLATFORM_HOST (design §9): the base look, no centre.
export const PlatformApp = ({ theme, i18n }: { theme: Theme; i18n: I18n }) => (
  <SessionProviders theme={theme} i18n={i18n}>
    <RouterProvider router={platformRouter} />
  </SessionProviders>
)
