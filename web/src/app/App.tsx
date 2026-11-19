import { useState } from 'react'
import { RouterProvider } from 'react-router/dom'

import { TrialLoginGate } from 'src/auth/TrialLoginGate'

import { AppProviders } from './providers'
import { router } from './router'
import { createAppTheme } from './theme'

import type { Theme } from '@mui/material/styles'
import type { i18n as I18n } from 'i18next'
import type { CentreContextDto, CentreLookDto } from 'src/api/model'

type AppProps = { theme: Theme; i18n: I18n; centre: CentreContextDto; trialLogin: string | null }

export const App = ({ theme, i18n, centre, trialLogin }: AppProps) => {
  const [shell, setShell] = useState({ theme, centre })
  const applyLook = (look: CentreLookDto) => {
    setShell((current) => ({ centre: { ...current.centre, look }, theme: createAppTheme(look) }))
  }
  return (
    <AppProviders theme={shell.theme} i18n={i18n} centre={shell.centre} applyLook={applyLook}>
      <TrialLoginGate username={trialLogin}>
        <RouterProvider router={router} />
      </TrialLoginGate>
    </AppProviders>
  )
}
