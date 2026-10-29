import { styled } from '@mui/material/styles'

import { enterAnimation, motion } from 'src/app/motion'

import type { ComponentPropsWithRef } from 'react'

const EnterRoot = styled('div')(() => enterAnimation(motion.surfaceRise))

export const Enter = (props: ComponentPropsWithRef<'div'>) => <EnterRoot {...props} />
