import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import * as Sentry from '@sentry/react'

import { App } from 'src/app/App'
import { ShellProviders } from 'src/app/providers'
import { boot } from 'src/centre/boot'
import { BootFallbackView } from 'src/centre/BootFallbackView'
import { waitForFonts } from 'src/centre/waitForFonts'
import { env } from 'src/config/env'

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

const { context, language, i18n, theme, fontPair } = boot()
document.documentElement.lang = language
if (context.kind === 'ok' || context.kind === 'suspended') document.title = context.centre.name

await waitForFonts(fontPair)

createRoot(root).render(
  <StrictMode>
    {context.kind === 'ok' ? (
      <App theme={theme} i18n={i18n} centre={context.centre} />
    ) : (
      <ShellProviders theme={theme} i18n={i18n}>
        <BootFallbackView context={context} />
      </ShellProviders>
    )}
  </StrictMode>,
)
