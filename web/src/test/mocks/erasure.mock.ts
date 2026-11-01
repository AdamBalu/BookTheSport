import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type { ErasureCentreDto, ErasurePreviewDto, ErasureResultDto, ErrorCode } from 'src/api/model'

const ME_URL = 'http://localhost/api/me'
const PREVIEW_URL = `${ME_URL}/erasure-preview`
const DELETE_PROFILE_URL = `${ME_URL}/profile`
const DELETE_ACCOUNT_URL = `${ME_URL}/account`
const EXPORT_URL = `${ME_URL}/data-export`

export const jihErasureCentre: ErasureCentreDto = {
  centreName: 'Sportcentrum Jih',
  current: true,
  upcomingBookings: 0,
  debtMinor: 0,
  creditMinor: 0,
  passMinor: 0,
  currency: 'CZK',
  payoutAllowed: false,
  blockers: [],
}

export const severErasureCentre: ErasureCentreDto = {
  centreName: 'Fit Aréna Sever',
  current: false,
  upcomingBookings: 0,
  debtMinor: 0,
  creditMinor: 0,
  passMinor: 0,
  currency: 'EUR',
  payoutAllowed: false,
  blockers: [],
}

export const erasurePreview = (change: Partial<ErasurePreviewDto> = {}): ErasurePreviewDto => ({
  reauthRequired: false,
  centres: [jihErasureCentre],
  loginAfterThisCentre: 'removed',
  loginAfterEverywhere: 'removed',
  ...change,
})

export const erasureResult = (change: Partial<ErasureResultDto> = {}): ErasureResultDto => ({
  loginRemoved: true,
  loginOutcome: 'removed',
  pending: false,
  ...change,
})

export const erasurePreviewHandler = (preview: () => ErasurePreviewDto) =>
  http.get(PREVIEW_URL, ({ request }) => (isAuthorized(request) ? HttpResponse.json(preview()) : unauthorized()))

export const erasurePreviewFailsHandler = () => http.get(PREVIEW_URL, () => HttpResponse.error())

type DeleteAnswer = ErasureResultDto | { status: number; code: ErrorCode; details?: string[] }

const deleteAnswer = (request: Request, answer: DeleteAnswer) => {
  if (!isAuthorized(request)) return unauthorized()
  return 'status' in answer ? failure(answer.status, answer.code, answer.details) : HttpResponse.json(answer)
}

export const deleteProfileHandler = (answer: DeleteAnswer, onCall?: () => void) =>
  http.delete(DELETE_PROFILE_URL, ({ request }) => {
    onCall?.()
    return deleteAnswer(request, answer)
  })

export const deleteAccountHandler = (answer: DeleteAnswer, onCall?: () => void) =>
  http.delete(DELETE_ACCOUNT_URL, ({ request }) => {
    onCall?.()
    return deleteAnswer(request, answer)
  })

export const deleteProfileUnreachableHandler = () => http.delete(DELETE_PROFILE_URL, () => HttpResponse.error())

export const dataExportHandler = (hold: () => Promise<void> = () => Promise.resolve()) =>
  http.post(EXPORT_URL, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    await hold()
    return HttpResponse.json({ format: 'bookthesport.personal-data/1' })
  })

export const dataExportFailsHandler = () => http.post(EXPORT_URL, () => new HttpResponse(null, { status: 500 }))

export const meErasurePendingHandler = () => http.get(ME_URL, () => failure(409, 'ACCOUNT_ERASURE_PENDING'))

export const STAFF_MEMBER_PATH = '/staff/d0000000-0000-4000-8000-000000000203'

export const staffErasurePendingHandler = () =>
  http.patch(`http://localhost/api${STAFF_MEMBER_PATH}`, () => failure(409, 'ACCOUNT_ERASURE_PENDING'))
