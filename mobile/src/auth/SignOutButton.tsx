import { useTranslation } from 'react-i18next'
import { Button } from 'react-native-paper'

import { useAuth } from './useAuth'

export const SignOutButton = () => {
  const { t } = useTranslation()
  const { signOut } = useAuth()
  return (
    <Button testID="auth.signOutButton" onPress={() => void signOut()}>
      {t('auth.signOut')}
    </Button>
  )
}
