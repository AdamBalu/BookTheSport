import { BlocksSummary } from './BlocksSummary'
import { lengthIssue, type PickedSelection } from './pickedSelection'
import { SelectionSummary, type SummaryPlace } from './SelectionSummary'

type PickedSummaryProps = {
  picked: PickedSelection
  place: SummaryPlace
  blocked: boolean
  limitNote?: string | null
  onRemove: (resourceId: string) => void
  onCleared: () => void
}

// The selection's summary in both modes: one block alone, several with a row each.
export const PickedSummary = ({
  picked,
  place,
  blocked,
  limitNote = null,
  onRemove,
  onCleared,
}: PickedSummaryProps) => {
  const shared = {
    picked,
    place,
    blocked,
    issue: lengthIssue(picked.activity.offeredMinutes, picked.blocks),
    onCleared,
  }
  return picked.blocks.length === 1 ? (
    <SelectionSummary {...shared} />
  ) : (
    <BlocksSummary {...shared} limitNote={limitNote} onRemove={onRemove} />
  )
}
