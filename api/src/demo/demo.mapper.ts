// agent-stack:sample-module (deletable) — see demo.module.ts for the removal checklist.
import { Injectable } from '@nestjs/common'

import { DemoItem } from '../../generated/prisma'
import { EntityInput } from '../utils/type.utils'
import { DemoItemDto, DemoItemPostReqDto } from './demo.dto'

@Injectable()
export class DemoMapper {
  mapDemoItemToDto(item: DemoItem): DemoItemDto {
    return {
      id: item.id,
      name: item.name,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    }
  }

  mapArrayDemoItemToDto(items: DemoItem[]): DemoItemDto[] {
    return items.map((item) => this.mapDemoItemToDto(item))
  }

  createDemoItemFromDto(dto: DemoItemPostReqDto): EntityInput<DemoItem> {
    return { name: dto.name }
  }
}
