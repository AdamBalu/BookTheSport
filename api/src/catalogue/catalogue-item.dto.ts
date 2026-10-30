import { PlainName } from '../common/validation/plain-name.decorator'

export const NAME_MIN = 1
export const NAME_MAX = 60

/** The name of an activity, resource or add-on (design §2, XC-19): `PlainName`, 1–60 characters. */
export const CatalogueName = () => PlainName(NAME_MIN, NAME_MAX)
