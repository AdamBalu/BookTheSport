import { HttpResponse } from 'msw'

import type { ErrorCode } from 'src/api/model'

// What every scenario handler checks and answers: the test token, a bare 401, and the api's error body.
export const isAuthorized = (request: Request) => request.headers.get('Authorization') === 'Bearer test-access-token'
export const unauthorized = () => new HttpResponse(null, { status: 401 })
export const failure = (statusCode: number, code: ErrorCode, details?: string[]) =>
  HttpResponse.json({ statusCode, code, message: code, ...(details && { details }) }, { status: statusCode })
