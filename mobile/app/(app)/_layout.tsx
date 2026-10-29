import { useTranslation } from 'react-i18next'
import { Redirect, Stack } from 'expo-router'

import { LOGIN_ROUTE } from 'src/app/routes'
import { SignOutButton } from 'src/auth/SignOutButton'
import { useAuth } from 'src/auth/useAuth'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

// Auth gate for the authenticated group — the expo-router equivalent of ProtectedRoute.
const AppLayout = () => {
  const { t } = useTranslation()
  const { status } = useAuth()
  if (status === 'loading') return <FullPageSpinner />
  if (status === 'signedOut') return <Redirect href={LOGIN_ROUTE} />
  return <Stack screenOptions={{ title: t('app.title'), headerRight: () => <SignOutButton /> }} />
}

export default AppLayout
