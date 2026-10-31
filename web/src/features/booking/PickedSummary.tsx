import { BlocksSummary } from './BlocksSummary'
import { lengthIssue, type PickedSelection } from './pickedSelection'
import { SelectionSummary, type SummaryPlace } from './SelectionSummary'
import { useSummaryContent } from './useSummaryContent'

type PickedSummaryProps = {
  picked: PickedSelection
  place: SummaryPlace
  blocked: boolean
  limitNote?: string | null
  onRemove: (resourceId: string) => void
  onCleared: () => void
}

// The selection's summary in both modes: one block alone, several with a row each. The price lives here, so going from
// one block to two keeps the last total on screen until the new quote arrives.
export const PickedSummary = ({
  picked,
  place,
  blocked,
  limitNote = null,
  onRemove,
  onCleared,
}: PickedSummaryProps) => {
  const issue = lengthIssue(picked.activity.offeredMinutes, picked.blocks)
  const content = useSummaryContent(picked, issue, blocked, onCleared)
  const shared = { picked, place, content }
  return picked.blocks.length === 1 ? (
    <SelectionSummary {...shared} />
  ) : (
    <BlocksSummary {...shared} limitNote={limitNote} onRemove={onRemove} />
  )
}
