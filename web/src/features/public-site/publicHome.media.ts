import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'

const { calendar, publicHome } = mockupTokens

// screen-public-home sizes by width alone: a tablet from 768 px, then the calendar's 1280 and 1800 px steps.
export const tabletUp = `@media (min-width: ${px(publicHome.tabletFrom)})`
export const desktopUp = `@media (min-width: ${px(calendar.horizontalFrom)})`
export const wideUp = `@media (min-width: ${px(calendar.wideFrom)})`
