import { type ReactNode, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import * as Sentry from '@sentry/react'

import { DEFAULT_FONT_PAIR } from 'src/app/fontPairs'
import { ShellProviders } from 'src/app/providers'
import { createAppTheme } from 'src/app/theme'
import { scrubTrialLogin, takeTrialLogin } from 'src/auth/trialLogin'
import { boot } from 'src/centre/boot'
import { BootFallbackView } from 'src/centre/BootFallbackView'
import { waitForFonts } from 'src/centre/waitForFonts'
import { ErrorView } from 'src/components/ErrorView'
import { env } from 'src/config/env'
import { initI18n } from 'src/i18n/i18n'
import { resolveLanguage } from 'src/i18n/language'

import type { Theme } from '@mui/material/styles'
import type { i18n as I18n } from 'i18next'

import 'src/app/fonts'

// Before Sentry starts, so neither its page-load trace nor a breadcrumb ever sees the trial username.
const trialLogin = takeTrialLogin()

if (env.SENTRY_DSN) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.1,
    beforeBreadcrumb: scrubTrialLogin,
  })
}

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root element')

const render = (app: ReactNode) => {
  createRoot(root).render(<StrictMode>{app}</StrictMode>)
}

// A chunk that fails to load (a deploy replaced it, the network dropped) still ends on a page, never a white screen.
const renderLoadFailure = (error: unknown, theme: Theme, i18n: I18n) => {
  Sentry.captureException(error)
  render(
    <ShellProviders theme={theme} i18n={i18n}>
      <ErrorView />
    </ShellProviders>,
  )
}

if (window.location.hostname === env.PLATFORM_HOST) {
  // The platform console (design §9): no centre, the base look, Czech unless the visitor chose otherwise.
  const language = resolveLanguage('cs')
  const i18n = initI18n(language)
  document.documentElement.lang = language
  document.title = i18n.t('platform.brand')
  const theme = createAppTheme(null)
  try {
    // Loaded only here, so its router never registers on a centre host; fetched while the fonts load.
    const [{ PlatformApp }] = await Promise.all([import('src/platform/PlatformApp'), waitForFonts(DEFAULT_FONT_PAIR)])
    render(<PlatformApp theme={theme} i18n={i18n} />)
  } catch (error) {
    renderLoadFailure(error, theme, i18n)
  }
} else {
  const { context, language, i18n, theme, fontPair } = boot()
  document.documentElement.lang = language
  if (context.kind === 'ok' || context.kind === 'suspended') document.title = context.centre.name

  if (context.kind === 'ok') {
    try {
      // Loaded only here, so the centre router never initialises on the platform host; fetched while the fonts load.
      const [{ App }] = await Promise.all([import('src/app/App'), waitForFonts(fontPair)])
      render(<App theme={theme} i18n={i18n} centre={context.centre} trialLogin={trialLogin} />)
    } catch (error) {
      renderLoadFailure(error, theme, i18n)
    }
  } else {
    await waitForFonts(fontPair)
    render(
      <ShellProviders theme={theme} i18n={i18n}>
        <BootFallbackView context={context} />
      </ShellProviders>,
    )
  }
}
