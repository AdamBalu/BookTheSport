import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { Link } from 'react-router'

import { START_ROUTE } from 'src/app/routes'
import { useAuthActions } from 'src/auth/useAuthActions'
import { useMe } from 'src/auth/useMe'
import { Button } from 'src/components/Button'
import { CentreLogoMark } from 'src/components/CentreLogoMark'
import { StateView } from 'src/components/StateView'

import { useCentre } from './useCentre'

const ToStart = ({ label }: { label: string }) => (
  <Button component={Link} to={START_ROUTE} variant="text" size="small">
    {label}
  </Button>
)

// Signing in again would loop for someone the api turns away, so they get the way out.
const SignOut = () => {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  return (
    <Button variant="text" size="small" onClick={() => void signOut()}>
      {t('nav.signOut')}
    </Button>
  )
}

const PreliveAction = () => {
  const { t } = useTranslation()
  const auth = useAuth()
  const me = useMe()
  if (auth.isLoading) return null
  if (!auth.isAuthenticated) return <ToStart label={t('auth.signIn')} />
  if (me.isPending) return null
  if (me.data && (me.data.staff !== null || me.data.support !== null)) return <ToStart label={t('boot.preliveBack')} />
  return <SignOut />
}

// screen-centre-prelive (G-M1): a centre being moved here, in its own look; only its staff get past this page (P19).
// `turnedAway`: a parent already read the 503 from `/me`. Reading it again here would refetch on mount, the parent would
// go back to its loader, and the two would take turns for as long as the page is open.
export const CentrePreliveView = ({ turnedAway = false }: { turnedAway?: boolean }) => {
  const { t } = useTranslation()
  const centre = useCentre()
  return (
    <StateView
      mark={<CentreLogoMark />}
      title={centre.name}
      message={t('boot.prelive')}
      action={turnedAway ? <SignOut /> : <PreliveAction />}
    />
  )
}
