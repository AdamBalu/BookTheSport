import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Text } from 'react-native-paper'

import { showSnackbar } from 'src/common/snackbar.store'
import { FullPageCenter } from 'src/components/FullPageCenter'

import { useAuth } from './useAuth'

// Public sign-in screen, rendered by app/(auth)/login.tsx; the redirect after sign-in is the route's job.
export const LoginView = () => {
  const { t } = useTranslation()
  const { signIn } = useAuth()
  const [pending, setPending] = useState(false)

  const onSignIn = async () => {
    setPending(true)
    const ok = await signIn()
    setPending(false)
    if (!ok) showSnackbar(t('auth.login.failed'), 'error')
  }

  return (
    <FullPageCenter>
      <Text variant="headlineSmall" accessibilityRole="header">
        {t('auth.login.title')}
      </Text>
      <Button
        mode="contained"
        testID="auth.login.signInButton"
        loading={pending}
        disabled={pending}
        onPress={() => void onSignIn()}
      >
        {t('auth.login.signIn')}
      </Button>
    </FullPageCenter>
  )
}
