import { Navigate } from 'react-router'

import { useCentreModules } from 'src/centre/useCentre'

import { productTabPath, productTabsOf } from './productTab'

// "Produkty" opens on the first tab this centre has; the route's module gate says one exists.
export const ProductsHomeRedirect = () => {
  const [first = 'passes'] = productTabsOf(useCentreModules())
  return <Navigate to={productTabPath(first)} replace />
}
