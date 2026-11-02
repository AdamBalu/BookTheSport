import { http, HttpResponse } from 'msw'

import { failure, isAuthorized, unauthorized } from './respond'

import type {
  EntryArriveDto,
  EntryOptionDto,
  EntryRowDto,
  EntryTakeDto,
  EntryViewDto,
  ErrorCode,
  TodayEntriesDto,
} from 'src/api/model'

const API = 'http://localhost/api/reception/entries'

export const ENTRY_QR = 'abcdefghijklmnopqrstuvwxyz0123456789-_ABCDE'
export const OTHER_ENTRY_QR = 'ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210-_abcde'
export const PROFILE_ID = 'c0000000-0000-4000-8000-0000000000a1'
export const ENTRY_ID = 'e0000000-0000-4000-8000-000000000001'

export const passOption = (extra: Partial<EntryOptionDto> = {}): EntryOptionDto => ({
  kind: 'pass',
  passId: 'p0000000-0000-4000-8000-000000000001',
  allowanceId: 'a0000000-0000-4000-8000-000000000001',
  membershipId: null,
  name: '10 entries',
  activityName: 'Bouldering',
  available: 7,
  granted: 10,
  validUntil: '2026-11-14',
  ...extra,
})

export const membershipOption = (extra: Partial<EntryOptionDto> = {}): EntryOptionDto => ({
  kind: 'membership',
  passId: null,
  allowanceId: null,
  membershipId: 'b0000000-0000-4000-8000-000000000001',
  name: 'Monthly membership',
  activityName: null,
  available: null,
  granted: null,
  validUntil: '2026-11-30',
  ...extra,
})

export const entryRow = (extra: Partial<EntryRowDto> = {}): EntryRowDto => ({
  id: ENTRY_ID,
  at: '2026-11-02T13:32:00.000Z',
  customerProfileId: PROFILE_ID,
  firstName: 'Jana',
  lastName: 'Nováková',
  passName: '10 entries',
  activityName: 'Bouldering',
  membershipName: null,
  remaining: 6,
  granted: 10,
  via: 'scan',
  undoable: true,
  ...extra,
})

export const membershipRow = (extra: Partial<EntryRowDto> = {}) =>
  entryRow({
    passName: null,
    activityName: null,
    membershipName: 'Monthly membership',
    remaining: null,
    granted: null,
    ...extra,
  })

export const entryView = (extra: Partial<EntryViewDto> = {}): EntryViewDto => ({
  outcome: 'choose',
  customerProfileId: PROFILE_ID,
  firstName: 'Jana',
  lastName: 'Nováková',
  blocked: false,
  options: [passOption()],
  entry: null,
  lastEntryAt: null,
  endedPassName: null,
  endedOn: null,
  notes: [],
  ...extra,
})

export const enteredView = (extra: Partial<EntryViewDto> = {}) =>
  entryView({ outcome: 'entered', entry: entryRow(), ...extra })

export const undoneView = () => entryView({ outcome: 'undone', entry: entryRow({ remaining: 7, undoable: false }) })

export const noEntries: TodayEntriesDto = { date: '2026-11-02', entries: [], total: 0 }

type Refusal = { status: number; code: ErrorCode; details?: string[] }
const isRefusal = (answer: object): answer is Refusal => 'code' in answer

type EntriesScenario = {
  arrive?: (body: EntryArriveDto) => EntryViewDto | Refusal
  take?: (body: EntryTakeDto) => EntryViewDto | Refusal
  undo?: (entryId: string) => EntryViewDto | Refusal
  today?: () => TodayEntriesDto | Refusal
}

export type EntriesSeen = {
  arrives: EntryArriveDto[]
  takes: EntryTakeDto[]
  undos: string[]
  todays: number
  urls: string[]
}

export const seenEntries = (): EntriesSeen => ({ arrives: [], takes: [], undos: [], todays: 0, urls: [] })

const answerOf = (answer: EntryViewDto | TodayEntriesDto | Refusal) =>
  isRefusal(answer) ? failure(answer.status, answer.code, answer.details) : HttpResponse.json(answer)

export const entriesHandlers = (
  seen: EntriesSeen,
  {
    arrive = () => entryView(),
    take = () => enteredView(),
    undo = () => undoneView(),
    today = () => noEntries,
  }: EntriesScenario = {},
) => [
  http.post(`${API}/arrive`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen.urls.push(request.url)
    const body = (await request.json()) as EntryArriveDto
    seen.arrives.push(body)
    return answerOf(arrive(body))
  }),
  http.post<{ entryId: string }>(`${API}/:entryId/undo`, ({ request, params }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen.undos.push(params.entryId)
    return answerOf(undo(params.entryId))
  }),
  http.post(API, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    const body = (await request.json()) as EntryTakeDto
    seen.takes.push(body)
    return answerOf(take(body))
  }),
  http.get(API, ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    seen.todays += 1
    return answerOf(today())
  }),
]
