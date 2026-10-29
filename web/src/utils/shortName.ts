// "Martin S." (mockup screen-admin-staff); without both names the fallback (the e-mail) stands in.
export const shortName = (firstName: string | null, lastName: string | null, fallback: string) =>
  firstName && lastName ? `${firstName} ${lastName.charAt(0)}.` : fallback
