import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'

import { reasonOnlySchema, refundChoiceSchema, type RefundChoiceValues } from './refundChoice.schema'

import type { RefundChoiceDto, RefundTarget } from 'src/api/model'

type RefundChoiceOptions = {
  // The policy's default, from the preview.
  target: RefundTarget
  creditAllowed: boolean
  // A closure refunds with this reason already chosen (RES-7).
  closure: boolean
  // Only "Důvod": no refund follows, so nothing would keep a note.
  reasonOnly?: boolean
}

// The refund section's form: the route answers 400 without it whenever the preview returns money.
export const useRefundChoice = ({ target, creditAllowed, closure, reasonOnly = false }: RefundChoiceOptions) => {
  const defaults: RefundChoiceValues = {
    target: creditAllowed ? target : 'original_method',
    reason: closure ? 'closure' : null,
    note: '',
  }
  const form = useForm<RefundChoiceValues>({
    resolver: zodResolver(reasonOnly ? reasonOnlySchema : refundChoiceSchema),
    values: defaults,
    resetOptions: { keepDirtyValues: true },
  })
  return {
    control: form.control,
    reset: () => {
      form.reset(defaults)
    },
    // Validates, then hands the route its body; a missing reason stays on screen as its error.
    confirm: (send: (choice: RefundChoiceDto) => void) => {
      void form.handleSubmit(({ target: chosen, reason, note }) => {
        if (reason !== null)
          send({ target: chosen, reason, ...(reason === 'other' && !reasonOnly && { note: note.trim() }) })
      })()
    },
  }
}

export type RefundChoice = ReturnType<typeof useRefundChoice>
