// A copy of `items` with the item at `from` moved to `to`; the others keep their order.
export const moveItem = <T>(items: readonly T[], from: number, to: number): T[] => {
  const moved = [...items]
  const [item] = moved.splice(from, 1)
  if (item === undefined) return [...items]
  moved.splice(to, 0, item)
  return moved
}
