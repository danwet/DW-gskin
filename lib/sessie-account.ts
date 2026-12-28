export type Account = { name: string | null; email: string; image: string | null };

/** Gebruik uitsluitend de door Auth.js geverifieerde sessie. De Mac-proxy
 * voegt de bestaande sessiecookie toe; geen identiteit uit cache of invoer.
 */
export async function leesSessieAccount(request: typeof fetch = fetch): Promise<Account | null> {
  try {
    const response = await request("/api/auth/session", { cache: "no-store" });
    if (!response.ok) return null;
    const session = await response.json();
    const user = session?.user;
    if (typeof user?.id !== "string" || !user.id.trim() || typeof user.email !== "string" || !user.email.trim()) return null;
    return {
      email: user.email.trim().toLowerCase(),
      name: typeof user.name === "string" ? user.name : null,
      image: typeof user.image === "string" ? user.image : null,
    };
  } catch { return null; }
}
