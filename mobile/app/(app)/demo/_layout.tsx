import { Slot } from 'expo-router'

import { Role } from 'src/auth/role.enum'
import { useRoles } from 'src/auth/useRoles'
import { ForbiddenView } from 'src/components/ForbiddenView'

// Role gate (UX only — the api enforces authorization): the demo api admits ProductsAdmin only.
// agent-stack:sample-feature (deletable) — goes with src/features/demo/.
const DemoLayout = () => (useRoles().includes(Role.ProductsAdmin) ? <Slot /> : <ForbiddenView />)

export default DemoLayout
