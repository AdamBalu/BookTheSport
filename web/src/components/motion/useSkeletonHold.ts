import { motion } from 'src/app/motion'

import { useLoaderVisibility } from '../useLoaderVisibility'

// For a LateSkeleton in a branch of its own, whose parent would drop it the moment the answer comes: true while loading,
// and on until a skeleton that has shown has stayed its minimum, so an answer just after the delay can't flash it.
export const useSkeletonHold = (loading: boolean) =>
  !useLoaderVisibility(loading, { delay: motion.skeletonDelay, min: motion.skeletonMin }).showContent
