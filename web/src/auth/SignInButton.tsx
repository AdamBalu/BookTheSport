import { useTranslation } from 'react-i18next'

import { Button } from 'src/components/Button'

import { useSignIn } from './useSignIn'

// The guest's "Přihlásit se" (screen-public-home app bar).
export const SignInButton = ({ className }: { className?: string }) => {
  const { t } = useTranslation()
  const signIn = useSignIn()
  return (
    <Button className={className} variant="text" size="small" onClick={signIn}>
      {t('auth.signIn')}
    </Button>
  )
}
