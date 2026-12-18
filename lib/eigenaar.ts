const STANDAARD_EIGENAAR = "me@danwet.me";

/** E-mailadressen die mogen inloggen; standaard alleen de eigenaar. */
export function toegestaneEmails(): string[] {
  const ruw = process.env.ALLOWED_EMAILS ?? process.env.DEV_LOGIN_EMAIL ?? STANDAARD_EIGENAAR;
  const lijst = ruw
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return lijst.length ? lijst : [STANDAARD_EIGENAAR];
}

export function isToegestaneEmail(email?: string | null): boolean {
  const schoon = (email ?? "").trim().toLowerCase();
  return Boolean(schoon) && toegestaneEmails().includes(schoon);
}

export function isHoofdEigenaar(email?: string | null): boolean {
  const schoon = (email ?? "").trim().toLowerCase();
  return Boolean(schoon) && schoon === toegestaneEmails()[0];
}

/**
 * Of een assessment/scan bij deze gebruiker hoort. Oude assessments van vóór
 * ownerId (met name Gmail) horen bij de hoofd-eigenaar.
 */
export function magItemZien(item: { ownerId?: string }, user: { id: string; email: string }): boolean {
  if (item.ownerId) return item.ownerId === user.id;
  return isHoofdEigenaar(user.email);
}
