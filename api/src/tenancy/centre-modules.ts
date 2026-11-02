import { CheckInMode } from '../../generated/prisma'

/** Centre modules design §3, in the console's order. */
export enum CentreModuleEnum {
  RESERVATIONS = 'reservations',
  PASSES = 'passes',
  VOUCHERS = 'vouchers',
  CREDIT = 'credit',
  ONLINE_PAYMENTS = 'onlinePayments',
  STUDENT_STATUS = 'studentStatus',
  BENEFIT_CARDS = 'benefitCards',
  CHECK_IN = 'checkIn',
}

export type CentreModuleSet = Readonly<Record<CentreModuleEnum, boolean>>

/** The eight columns of `centre`, as a row carries them. */
export interface CentreModuleColumns {
  moduleReservations: boolean
  modulePasses: boolean
  moduleVouchers: boolean
  moduleCredit: boolean
  moduleOnlinePayments: boolean
  moduleStudentStatus: boolean
  moduleBenefitCards: boolean
  moduleCheckIn: boolean
}

/** What `CentreResolver` adds to its `select`. */
export const MODULE_COLUMNS_SELECT = {
  moduleReservations: true,
  modulePasses: true,
  moduleVouchers: true,
  moduleCredit: true,
  moduleOnlinePayments: true,
  moduleStudentStatus: true,
  moduleBenefitCards: true,
  moduleCheckIn: true,
} as const satisfies Record<keyof CentreModuleColumns, true>

export const moduleSetOf = (row: CentreModuleColumns): CentreModuleSet => ({
  [CentreModuleEnum.RESERVATIONS]: row.moduleReservations,
  [CentreModuleEnum.PASSES]: row.modulePasses,
  [CentreModuleEnum.VOUCHERS]: row.moduleVouchers,
  [CentreModuleEnum.CREDIT]: row.moduleCredit,
  [CentreModuleEnum.ONLINE_PAYMENTS]: row.moduleOnlinePayments,
  [CentreModuleEnum.STUDENT_STATUS]: row.moduleStudentStatus,
  [CentreModuleEnum.BENEFIT_CARDS]: row.moduleBenefitCards,
  [CentreModuleEnum.CHECK_IN]: row.moduleCheckIn,
})

export const moduleColumnsOf = (set: CentreModuleSet): CentreModuleColumns => ({
  moduleReservations: set[CentreModuleEnum.RESERVATIONS],
  modulePasses: set[CentreModuleEnum.PASSES],
  moduleVouchers: set[CentreModuleEnum.VOUCHERS],
  moduleCredit: set[CentreModuleEnum.CREDIT],
  moduleOnlinePayments: set[CentreModuleEnum.ONLINE_PAYMENTS],
  moduleStudentStatus: set[CentreModuleEnum.STUDENT_STATUS],
  moduleBenefitCards: set[CentreModuleEnum.BENEFIT_CARDS],
  moduleCheckIn: set[CentreModuleEnum.CHECK_IN],
})

/** Rule 2 (§3). Rule 1 joins no two modules by need, so it is `violatesRules`' `core`. */
export const MODULE_DEPENDENCIES: Partial<Record<CentreModuleEnum, readonly CentreModuleEnum[]>> = {
  [CentreModuleEnum.BENEFIT_CARDS]: [CentreModuleEnum.RESERVATIONS, CentreModuleEnum.CHECK_IN],
}

/** `core`: rule 1 is broken. `needs`: what a module that is on is missing, by rule 2. As the two CHECKs on `centre`. */
export const violatesRules = (set: CentreModuleSet): { core: boolean; needs: CentreModuleEnum[] } => ({
  core: !set[CentreModuleEnum.RESERVATIONS] && !set[CentreModuleEnum.PASSES],
  needs: Object.values(CentreModuleEnum)
    .filter((module) => set[module])
    .flatMap((module) => MODULE_DEPENDENCIES[module] ?? [])
    .filter((needed) => !set[needed]),
})

/** Off never writes a setting (§2, 17): with Check-in off a stored mode stays, and reads as `off`. */
export const effectiveCheckInMode = (
  mode: CheckInMode,
  set: Pick<CentreModuleColumns, 'moduleCheckIn'>,
): CheckInMode => (set.moduleCheckIn ? mode : CheckInMode.off)
