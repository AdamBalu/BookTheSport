import { applyDecorators } from '@nestjs/common'
import { ValidateBy, ValidateIf } from 'class-validator'

/** A body priced or booked on one court (`resourceId` + `addOns`) or on several (`courts`, customer-booking §18.3). */
interface CourtsForm {
  resourceId?: unknown
  addOns?: unknown
  courts?: unknown
}

/** The single form's field: validated unless `courts` alone is sent (then it must be absent, see `CourtsOnly`). */
export const InSingleCourtForm = () =>
  ValidateIf((dto: CourtsForm, value: unknown) => dto.courts === undefined || value !== undefined)

/**
 * `courts` replaces the single form: validated when sent, and only without the top-level `resourceId` and `addOns`
 * ("courts must be sent without resourceId and addOns.").
 */
export const CourtsOnly = () =>
  applyDecorators(
    ValidateIf((dto: CourtsForm) => dto.courts !== undefined),
    ValidateBy({
      name: 'withoutSingleCourt',
      validator: {
        validate: (_value: unknown, args) => {
          const dto = args?.object as CourtsForm | undefined
          return dto?.resourceId === undefined && dto?.addOns === undefined
        },
        defaultMessage: () => 'courts must be sent without resourceId and addOns.',
      },
    }),
  )
