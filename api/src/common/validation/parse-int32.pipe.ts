import { ArgumentMetadata, BadRequestException, Injectable, ParseIntPipe } from '@nestjs/common'

const INT32_MAX = 2_147_483_647
const INT32_MIN = -2_147_483_648

/** `ParseIntPipe` limited to a database `integer`: a larger id is a 400, never a query that fails with 500. */
@Injectable()
export class ParseInt32Pipe extends ParseIntPipe {
  override async transform(value: string, metadata: ArgumentMetadata): Promise<number> {
    const parsed = await super.transform(value, metadata)
    if (parsed > INT32_MAX || parsed < INT32_MIN) {
      throw new BadRequestException('Validation failed (32-bit integer is expected)')
    }
    return parsed
  }
}
