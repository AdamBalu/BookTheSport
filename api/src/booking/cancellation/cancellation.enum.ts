/** Why a booking cannot be cancelled online now (`CancellationPreviewDto.reason`, the 409's detail). */
export enum CancellationBlockEnum {
  STARTED = 'started',
  NOT_ACTIVE = 'not_active',
  REFUND_UNAVAILABLE = 'refund_unavailable',
}
