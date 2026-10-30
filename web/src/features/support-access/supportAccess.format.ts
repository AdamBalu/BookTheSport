import { personInitials } from 'src/utils/initials'

import type { TFunction } from 'i18next'
import type { SupportGrantDto } from 'src/api/model'

// Who asked: their name, else their e-mail; a deleted account keeps the request but not the person (SetNull).
export const granteeName = (grant: SupportGrantDto, t: TFunction) =>
  grant.grantee ? (grant.grantee.name ?? grant.grantee.email) : t('supportAccess.deletedAccount')

export const granteeInitials = (grant: SupportGrantDto) => {
  if (!grant.grantee) return ''
  const [first = null, ...rest] = grant.grantee.name?.split(/\s+/) ?? []
  return personInitials(first, rest.join(' ') || null, grant.grantee.email)
}

const SEPARATOR = ' · '

// "jana@… · žádost dnes 9:40": the parts that are there, a middle dot apart.
export const joinCaption = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(SEPARATOR)
