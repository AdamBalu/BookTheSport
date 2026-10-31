const ROOMY_UP_TO = 2

// How a sport's tile sits in the two-column grid: an odd count's last tile takes the whole row, and one or two sports
// get the larger icon because they fill the height beside the photo.
export const activityTileLayout = (index: number, count: number) => ({
  wide: count % 2 === 1 && index === count - 1,
  roomy: count <= ROOMY_UP_TO,
})
