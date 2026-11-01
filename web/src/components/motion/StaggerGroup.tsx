import { styled } from '@mui/material/styles'

import { staggerChildren } from 'src/app/motion'

import { usePageSettled } from './useSettled'

import type { ComponentPropsWithRef } from 'react'

const StaggerRoot = styled('div', { shouldForwardProp: (prop) => prop !== 'settled' })<{ settled: boolean }>(
  ({ settled }) => (settled ? {} : staggerChildren()),
)

export const StaggerGroup = (props: ComponentPropsWithRef<'div'>) => {
  const settled = usePageSettled()
  return <StaggerRoot settled={settled} data-settled={settled} {...props} />
}
