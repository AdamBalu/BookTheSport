import { useCentreModules } from 'src/centre/useCentre'
import { NotFoundView } from 'src/components/NotFoundView'

import type { ReactNode } from 'react'
import type { CentreModulesDto } from 'src/api/model'

type ModuleName = keyof CentreModulesDto

type RequireModuleProps = { children: ReactNode } & (
  { needs: ModuleName; anyOf?: never } | { anyOf: ModuleName[]; needs?: never }
)

// A route of a module switched off here is a route that isn't there (design §9.1), as a foreign centre's is for `RequireStaff`.
// It sits inside the role guard, so the order of answers is the api's: a role too low is told so first.
export const RequireModule = ({ needs, anyOf, children }: RequireModuleProps) => {
  const modules = useCentreModules()
  const on = needs === undefined ? anyOf.some((name) => modules[name]) : modules[needs]
  return on ? <>{children}</> : <NotFoundView />
}
