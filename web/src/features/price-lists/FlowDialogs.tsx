import { ListActionDialog } from './ListActionDialog'
import { PublishDialog } from './PublishDialog'

import type { useListFlow } from './useListFlow'
import type { PriceListSummaryDto } from 'src/api/model'

type FlowDialogsProps = {
  flow: ReturnType<typeof useListFlow>
  name: string
  listName: string
  validFrom: string
  predecessor: PriceListSummaryDto | null
  pending: boolean
}

// The dialogs the editor's writes ask through: "Zveřejnit ceník" and the confirmed ⋯ actions (G6).
export const FlowDialogs = ({ flow, name, listName, validFrom, predecessor, pending }: FlowDialogsProps) => (
  <>
    <PublishDialog
      open={flow.publishing}
      name={name}
      validFrom={validFrom}
      predecessor={predecessor}
      publishing={pending}
      onConfirm={() => void flow.publish()}
      onClose={() => {
        flow.setPublishing(false)
      }}
    />
    <ListActionDialog
      action={flow.action}
      name={listName}
      pending={pending}
      onConfirm={() => void flow.runAction()}
      onClose={() => {
        flow.setAction(null)
      }}
    />
  </>
)
