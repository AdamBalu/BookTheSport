/** An aggregate over a centre's active `centre_admin` memberships (design §7): never who they are. */
export enum CentreAdminStatusEnum {
  /** No active centre admin with an invitation out: the row offers "Pozvat správce". */
  NONE = 'none',
  /** Invited, but nobody has signed in with 2FA yet. */
  INVITED = 'invited',
  /** At least one active centre admin has signed in with 2FA. */
  ACTIVE = 'active',
}
