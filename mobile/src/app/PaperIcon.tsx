import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'

import type { ComponentProps } from 'react'

type IconProps = { name: string; color?: string; size: number }

// Paper's icon source, wired explicitly (PaperProvider settings) instead of Paper's optional-require lookup.
export const PaperIcon = ({ name, color, size }: IconProps) => (
  <MaterialCommunityIcons
    name={name as ComponentProps<typeof MaterialCommunityIcons>['name']}
    color={color}
    size={size}
  />
)
