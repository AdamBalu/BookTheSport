import { Redirect } from 'expo-router'

import { DEMO_ROUTE } from 'src/app/routes'

const IndexRoute = () => <Redirect href={DEMO_ROUTE} />

export default IndexRoute
