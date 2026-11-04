import { ModuleLiveKind } from 'src/api/model'

import type { TFunction } from 'i18next'
import type { CentreModule, ModuleLiveItemDto } from 'src/api/model'

const KINDS = new Set<string>(Object.values(ModuleLiveKind))

const isKind = (kind: string): kind is ModuleLiveKind => KINDS.has(kind)

// A setting, not a count of things: the policy refunding to credit, the top-up rule asking for credit (plan §1).
const UNCOUNTED = new Set<ModuleLiveKind>([ModuleLiveKind.refund_to_credit, ModuleLiveKind.top_up_rule])

// A MODULE_LIVE refusal's details: `kind:count`, or `kind` alone where no count applies. What this build doesn't know
// is dropped, so a newer api can't break the sentence.
export const parseLiveDetails = (details: string[]): ModuleLiveItemDto[] =>
  details.flatMap((detail): ModuleLiveItemDto[] => {
    const [kind = '', count] = detail.split(':')
    if (!isKind(kind)) return []
    if (UNCOUNTED.has(kind)) return [{ kind, count: null }]
    const parsed = Number(count)
    return count !== undefined && Number.isInteger(parsed) ? [{ kind, count: parsed }] : []
  })

// "3 nadcházející rezervace, storna vrací peníze na kredit"; empty when nothing here can be named.
export const liveItemsText = (items: ModuleLiveItemDto[], t: TFunction) =>
  items
    .filter(({ kind }) => isKind(kind))
    .map(({ kind, count }) =>
      count === null
        ? t(`platform.centres.modules.live.${kind}`)
        : t(`platform.centres.modules.live.${kind}`, { count }),
    )
    .join(', ')

export const moduleNames = (modules: CentreModule[], t: TFunction) =>
  modules.map((module) => t(`platform.modules.${module}`)).join(', ')
