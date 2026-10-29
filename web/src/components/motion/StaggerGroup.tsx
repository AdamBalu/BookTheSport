import { styled } from '@mui/material/styles'

import { staggerChildren } from 'src/app/motion'

import { useSettled } from './useSettled'

import type { ComponentPropsWithRef } from 'react'

const StaggerRoot = styled('div', { shouldForwardProp: (prop) => prop !== 'settled' })<{ settled: boolean }>(
  ({ settled }) => (settled ? {} : staggerChildren()),
)

export const StaggerGroup = (props: ComponentPropsWithRef<'div'>) => {
  const settled = useSettled()
  return <StaggerRoot settled={settled} data-settled={settled} {...props} />
}
