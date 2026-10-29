import { RouterProvider } from 'react-router/dom'

import { AppProviders } from './providers'
import { router } from './router'

import type { Theme } from '@mui/material/styles'
import type { i18n as I18n } from 'i18next'
import type { CentreContextDto } from 'src/api/model'

export const App = (props: { theme: Theme; i18n: I18n; centre: CentreContextDto }) => (
  <AppProviders {...props}>
    <RouterProvider router={router} />
  </AppProviders>
)
