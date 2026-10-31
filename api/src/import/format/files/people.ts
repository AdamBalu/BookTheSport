import { FormatFile } from '../format.types'
import { BOOL, customerColumn, DATE, idColumn, INSTANT, oneOf, optional, ref, required, text } from './columns'

const NAME_MAX = 100
const EMAIL_MAX = 254
const PHONE_MAX = 50
const NOTE_MAX = 10_000
const REASON_MAX = 500

/** Stage B of design §3.3, with the name §13 reserves. E-mail and phone are read at `check`, where a bad one is a warning. */
export const PEOPLE_FILES: readonly FormatFile[] = [
  {
    file: 'customers',
    entityType: 'customer_profile',
    stage: 'B',
    importClass: 'M',
    naturalKey: ['email'],
    requiredFile: true,
    idRepeats: false,
    status: 'ready',
    waitsFor: null,
    guide: { cs: 'Zákazníci. Jediný povinný soubor.', en: 'Customers. The only required file.' },
    columns: [
      idColumn(),
      optional('first_name', text(NAME_MAX), 'Jméno.', 'First name.'),
      optional(
        'last_name',
        text(NAME_MAX),
        'Příjmení. Jednoslovné jméno patří sem.',
        'Last name. A one-word name goes here.',
      ),
      optional(
        'email',
        text(EMAIL_MAX),
        'E-mail. Podle něj si zákazník profil převezme při registraci.',
        'E-mail. A customer claims the profile with it at sign-up.',
      ),
      optional('phone', text(PHONE_MAX), 'Telefon.', 'Phone.'),
      optional('language', oneOf('cs', 'en'), 'Jazyk.', 'Language.'),
      optional(
        'customer_number',
        text(NAME_MAX),
        'Zákaznické číslo. Prázdné dostane další volné.',
        'Customer number. An empty one takes the next free number.',
      ),
      optional('date_of_birth', DATE, 'Datum narození.', 'Date of birth.'),
      optional('created_at', INSTANT, 'Kdy profil vznikl.', 'When the profile was created.'),
      optional('last_visit_at', INSTANT, 'Poslední návštěva.', 'Last visit.'),
      optional('blocked_at', INSTANT, 'Kdy byl zablokován.', 'When it was blocked.'),
      optional('block_reason', text(REASON_MAX), 'Důvod blokace.', 'Reason for the block.'),
      optional(
        'anonymised_at',
        INSTANT,
        'Kdy byl anonymizován. Takový řádek nepotřebuje jméno.',
        'When it was anonymised. Such a row needs no name.',
      ),
    ],
  },
  {
    file: 'persons',
    entityType: 'person',
    stage: 'B',
    importClass: 'M',
    naturalKey: null,
    requiredFile: false,
    idRepeats: false,
    status: 'pending',
    waitsFor: 'p4',
    guide: { cs: 'Další osoby na profilu, například děti.', en: 'Further people on a profile, such as children.' },
    columns: [
      idColumn(),
      customerColumn(),
      required('first_name', text(NAME_MAX), 'Jméno.', 'First name.'),
      required('last_name', text(NAME_MAX), 'Příjmení.', 'Last name.'),
      optional('date_of_birth', DATE, 'Datum narození.', 'Date of birth.'),
    ],
  },
  {
    file: 'consents',
    entityType: 'consent',
    stage: 'B',
    importClass: 'S',
    naturalKey: null,
    requiredFile: false,
    idRepeats: false,
    status: 'ready',
    waitsFor: null,
    guide: { cs: 'Souhlasy. Bez data se nepřenesou.', en: 'Consents. One with no date does not move.' },
    columns: [
      customerColumn(),
      required('kind', oneOf('terms', 'privacy', 'marketing'), 'Druh souhlasu.', 'Kind of consent.'),
      required('granted', BOOL, 'Udělen, nebo odvolán.', 'Granted or withdrawn.'),
      optional('given_at', INSTANT, 'Kdy byl udělen nebo odvolán.', 'When it was granted or withdrawn.'),
    ],
  },
  {
    file: 'customer_notes',
    entityType: 'customer_note',
    stage: 'B',
    importClass: 'S',
    naturalKey: null,
    requiredFile: false,
    idRepeats: false,
    status: 'ready',
    waitsFor: null,
    guide: {
      cs: 'Poznámky k zákazníkům. Dlouhá se rozdělí na části.',
      en: 'Notes on customers. A long one is split into parts.',
    },
    columns: [
      idColumn(),
      customerColumn(),
      required('text', text(NOTE_MAX), 'Text poznámky.', 'The note.'),
      optional('created_at', INSTANT, 'Kdy vznikla.', 'When it was written.'),
    ],
  },
  {
    file: 'group_memberships',
    entityType: 'group_membership',
    stage: 'B',
    importClass: 'M',
    naturalKey: ['customer_id', 'group_id', 'valid_from'],
    requiredFile: false,
    idRepeats: false,
    status: 'ready',
    waitsFor: null,
    guide: { cs: 'Kdo patří do které skupiny.', en: 'Who belongs to which group.' },
    columns: [
      customerColumn(),
      required('group_id', ref('customer_groups'), 'ID skupiny.', 'Group id.'),
      required('valid_from', DATE, 'Platí od.', 'Valid from.'),
      optional('valid_until', DATE, 'Platí do. Prázdné znamená natrvalo.', 'Valid until. Empty means permanent.'),
    ],
  },
]
