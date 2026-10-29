import { Paginator } from '../common/dto/paginator.dto'

export const createPaginatedDto = <T>(
  data: T[],
  pageSize: number,
  pageNumber: number,
  total: number,
): Paginator<T> => ({
  data,
  pageSize,
  pageNumber,
  pageCount: Math.ceil(total / pageSize),
  total,
})
