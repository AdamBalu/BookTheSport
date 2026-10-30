import { type ReactNode, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import * as Sentry from '@sentry/react'

import { DEFAULT_FONT_PAIR } from 'src/app/fontPairs'
import { ShellProviders } from 'src/app/providers'
import { createAppTheme } from 'src/app/theme'
import { boot } from 'src/centre/boot'
import { BootFallbackView } from 'src/centre/BootFallbackView'
import { waitForFonts } from 'src/centre/waitForFonts'
import { env } from 'src/config/env'
import { initI18n } from 'src/i18n/i18n'
import { resolveLanguage } from 'src/i18n/language'

import 'src/app/fonts'

if (env.SENTRY_DSN) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.1,
  })
}

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root element')

const render = (app: ReactNode) => {
  createRoot(root).render(<StrictMode>{app}</StrictMode>)
}

if (window.location.hostname === env.PLATFORM_HOST) {
  // The platform console (design §9): no centre, the base look, Czech unless the visitor chose otherwise.
  const language = resolveLanguage('cs')
  const i18n = initI18n(language)
  document.documentElement.lang = language
  document.title = i18n.t('platform.brand')
  await waitForFonts(DEFAULT_FONT_PAIR)
  // Loaded only here, so its router never registers on a centre host.
  const { PlatformApp } = await import('src/platform/PlatformApp')
  render(<PlatformApp theme={createAppTheme(null)} i18n={i18n} />)
} else {
  const { context, language, i18n, theme, fontPair } = boot()
  document.documentElement.lang = language
  if (context.kind === 'ok' || context.kind === 'suspended') document.title = context.centre.name

  await waitForFonts(fontPair)

  if (context.kind === 'ok') {
    // Loaded only here, so the centre router never initialises on the platform host.
    const { App } = await import('src/app/App')
    render(<App theme={theme} i18n={i18n} centre={context.centre} />)
  } else {
    render(
      <ShellProviders theme={theme} i18n={i18n}>
        <BootFallbackView context={context} />
      </ShellProviders>,
    )
  }
}
