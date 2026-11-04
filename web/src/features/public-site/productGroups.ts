import type { ProductKind, PublicProductDto } from 'src/api/model'

export type ProductGroupOf = { kind: ProductKind; products: PublicProductDto[] }

// A kind's tiles before "Zobrazit všechny": two rows of the tablet's grid.
export const PRODUCTS_SHOWN = 4

// The products by kind, each kind where its first product stands and each in the API's order.
export const productGroupsOf = (products: readonly PublicProductDto[]): ProductGroupOf[] => {
  const groups = new Map<ProductKind, PublicProductDto[]>()
  for (const product of products) groups.set(product.kind, [...(groups.get(product.kind) ?? []), product])
  return [...groups].map(([kind, list]) => ({ kind, products: list }))
}
