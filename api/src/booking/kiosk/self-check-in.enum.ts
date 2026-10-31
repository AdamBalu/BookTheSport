/** How a scan at the kiosk ended: this scan checked in, or an earlier one (or the desk) already had (design §4.2). */
export enum SelfCheckInOutcomeEnum {
  CHECKED_IN = 'checked_in',
  ALREADY_CHECKED_IN = 'already_checked_in',
}
