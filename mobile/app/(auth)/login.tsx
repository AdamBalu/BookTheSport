import { Redirect } from 'expo-router'

import { LoginView } from 'src/auth/LoginView'
import { useAuth } from 'src/auth/useAuth'
import { FullPageSpinner } from 'src/components/FullPageSpinner'

const LoginRoute = () => {
  const { status } = useAuth()
  if (status === 'loading') return <FullPageSpinner />
  if (status === 'signedIn') return <Redirect href="/" />
  return <LoginView />
}

export default LoginRoute
