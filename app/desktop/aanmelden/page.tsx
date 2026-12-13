import { auth, signIn } from "@/auth";
import { aanvraagSchema, handoffSalt, sessieCookie } from "@/lib/desktop-login";
import { encode } from "next-auth/jwt";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export default async function DesktopAanmelden({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resultaat = aanvraagSchema.safeParse(await searchParams);
  if (!resultaat.success) return <main className="p-8">Open aanmelden opnieuw vanuit Gskin op je Mac.</main>;
  const aanvraag = resultaat.data;
  const gebruiker = (await auth())?.user;

  async function aanmelden() {
    "use server";
    const query = new URLSearchParams({ ...aanvraag, port: String(aanvraag.port) });
    await signIn("google", { redirectTo: "/desktop/aanmelden?" + query });
  }

  async function bevestigen() {
    "use server";
    const sessie = await auth();
    const secret = process.env.AUTH_SECRET;
    if (!secret || !sessie?.user?.id) throw new Error("De aanmelding is verlopen.");
    const tokens = (await cookies()).getAll().filter(cookie => sessieCookie.test(cookie.name));
    if (!tokens.length) throw new Error("Geen actieve Gskin-sessie.");
    const code = await encode({ secret, salt: handoffSalt, maxAge: 60, token: {
      sub: sessie.user.id, challenge: aanvraag.challenge, tokens,
    } });
    const terug = new URL("http://127.0.0.1:" + aanvraag.port + "/native/aanmelding-terug");
    terug.searchParams.set("code", code);
    terug.searchParams.set("state", aanvraag.state);
    redirect(terug.href);
  }

  return <main className="mx-auto max-w-lg space-y-4 p-10">
    <h1 className="text-3xl font-semibold">Gskin voor Mac</h1>
    <form action={gebruiker?.email ? bevestigen : aanmelden} className="space-y-4">
      {gebruiker?.email && <p>Verbind de Gskin-app op deze Mac met {gebruiker.email}.</p>}
      <button type="submit" className="btn-primary px-4 py-2">{gebruiker?.email ? "Verbind met mijn Mac" : "Inloggen met Google"}</button>
    </form>
  </main>;
}
