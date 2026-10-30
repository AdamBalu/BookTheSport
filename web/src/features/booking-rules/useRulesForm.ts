import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'

import { bookingRulesSchema, type BookingRulesValues, toRulesValues } from './bookingRules.schema'
import { useRulesFormat } from './useRulesFormat'
import { useRulesSaver } from './useRulesSaver'

import type { BookingRulesDto } from 'src/api/model'

// The rules page's state: the cells as typed (validated inline, never reset by a refetch), their codecs, and the
// saver every field commits through.
export const useRulesForm = (rules: BookingRulesDto) => {
  const format = useRulesFormat()
  const methods = useForm<BookingRulesValues>({
    resolver: zodResolver(bookingRulesSchema(format)),
    defaultValues: toRulesValues(rules, format),
  })
  return { methods, format, saver: useRulesSaver(rules) }
}
export type RulesForm = ReturnType<typeof useRulesForm>
