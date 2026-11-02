import { SportIcon } from './SportIcon'

import type { ActivityDto } from 'src/api/model'

type SportActivity = Pick<ActivityDto, 'id' | 'name' | 'sportPreset'>

// An activity as a row of a sport dropdown, with its own icon.
export const activityOption = ({ id, name, sportPreset }: SportActivity) => ({
  value: id,
  label: name,
  icon: <SportIcon preset={sportPreset} />,
})
