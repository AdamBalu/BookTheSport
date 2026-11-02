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

/** What is off, in the console's order. */
export const modulesOffOf = (set: CentreModuleSet): CentreModuleEnum[] =>
  Object.values(CentreModuleEnum).filter((module) => !set[module])

/** Rule 1 (§3), from each side. */
const RULE_ONE_OTHER_HALF: Partial<Record<CentreModuleEnum, readonly CentreModuleEnum[]>> = {
  [CentreModuleEnum.RESERVATIONS]: [CentreModuleEnum.PASSES],
  [CentreModuleEnum.PASSES]: [CentreModuleEnum.RESERVATIONS],
}

/** Rule 2 (§3). Rule 1 joins no two modules by need, so it is `violatesRules`' `core`. */
export const MODULE_DEPENDENCIES: Partial<Record<CentreModuleEnum, readonly CentreModuleEnum[]>> = {
  [CentreModuleEnum.BENEFIT_CARDS]: [CentreModuleEnum.RESERVATIONS, CentreModuleEnum.CHECK_IN],
}

/** Why a switch can't move now (§10): a parent is off, a dependant is on, or it's rule 1's last one. */
export enum ModuleBlockReasonEnum {
  NEEDS = 'needs',
  NEEDED_BY = 'needed_by',
  CORE = 'core',
}

/** What is on in `set` and needs `module`, by rule 2. */
export const dependantsOn = (set: CentreModuleSet, module: CentreModuleEnum): CentreModuleEnum[] =>
  Object.values(CentreModuleEnum).filter((other) => set[other] && MODULE_DEPENDENCIES[other]?.includes(module))

/** Rule 1 first, as `PUT` refuses in that order: while it holds, nothing else can free the switch. */
export const moduleBlock = (
  set: CentreModuleSet,
  module: CentreModuleEnum,
): { blockedBy: CentreModuleEnum[]; blockReason: ModuleBlockReasonEnum | null } => {
  const blocked = (blockedBy: CentreModuleEnum[], blockReason: ModuleBlockReasonEnum) =>
    blockedBy.length === 0 ? null : { blockedBy, blockReason }
  const block = set[module]
    ? (blocked(RULE_ONE_OTHER_HALF[module]?.filter((other) => !set[other]) ?? [], ModuleBlockReasonEnum.CORE) ??
      blocked(dependantsOn(set, module), ModuleBlockReasonEnum.NEEDED_BY))
    : blocked(MODULE_DEPENDENCIES[module]?.filter((needed) => !set[needed]) ?? [], ModuleBlockReasonEnum.NEEDS)
  return block ?? { blockedBy: [], blockReason: null }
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
