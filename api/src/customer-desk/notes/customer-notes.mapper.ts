import { Injectable } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { CreateCustomerNoteDto } from './customer-notes.dto'

export interface CustomerNoteExtra {
  centreId: string
  customerProfileId: string
  authorStaffId: string
  updatedBy: string
}

@Injectable()
export class CustomerNotesMapper {
  createCustomerNoteFromDto(
    dto: CreateCustomerNoteDto,
    extra: CustomerNoteExtra,
  ): Prisma.CustomerNoteUncheckedCreateInput {
    return { ...extra, text: dto.text }
  }
}
