import type { ActivityDto, ResourceDto } from 'src/api/model'

type LabelledResource = Pick<ResourceDto, 'name' | 'activityIds'>
type LabelActivity = Pick<ActivityDto, 'id' | 'name'>

// A resource of one sport reads "Squash · Kurt 3"; a multi-purpose one ("Hřiště", "Hala A") its own name.
export const resourceLabel = (resource: LabelledResource, activities: readonly LabelActivity[]) => {
  const served = activities.filter((activity) => resource.activityIds.includes(activity.id))
  const [only] = served
  return served.length === 1 && only ? `${only.name} · ${resource.name}` : resource.name
}

export const isMultiPurpose = (resource: LabelledResource) => resource.activityIds.length > 1

// An activity reads as outdoor (the sun) only when it has courts and every one of them is outdoor.
export const isOutdoorActivity = (
  activityId: string,
  resources: readonly Pick<ResourceDto, 'activityIds' | 'indoor'>[],
) => {
  const served = resources.filter((resource) => resource.activityIds.includes(activityId))
  return served.length > 0 && served.every((resource) => !resource.indoor)
}
