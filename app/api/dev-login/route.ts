import { encode } from "@auth/core/jwt";
import { NextResponse } from "next/server";

/**
 * Alleen voor lokaal ontwikkelen en het controleren van schermen zonder de
 * Google-login. Zet een geldige Auth.js-sessiecookie en stuurt door naar de app.
 *
 * Actief zodra `ALLOW_DEV_LOGIN=1` in `.env.local` staat — nooit in productie.
 */
export async function GET(request: Request) {
  if (process.env.NODE_ENV === "production" || process.env.ALLOW_DEV_LOGIN !== "1") {
    return new Response("Not found", { status: 404 });
  }

  const secret = process.env.AUTH_SECRET;
  if (!secret) return new Response("AUTH_SECRET ontbreekt", { status: 500 });

  // In development (http) gebruikt Auth.js deze cookienaam; de salt van de
  // versleuteling is gelijk aan de cookienaam.
  const cookieNaam = "authjs.session-token";
  const token = {
    sub: process.env.DEV_LOGIN_ID ?? "dev-user",
    email: process.env.DEV_LOGIN_EMAIL ?? "dev@localhost",
    name: process.env.DEV_LOGIN_NAME ?? "Dev",
    picture: null,
  };
  const jwt = await encode({ token, secret, salt: cookieNaam, maxAge: 60 * 60 * 12 });

  const doel = new URL("/", request.url);
  const gevraagd = new URL(request.url).searchParams.get("naar");
  if (gevraagd?.startsWith("/")) doel.pathname = gevraagd;

  const antwoord = NextResponse.redirect(doel);
  antwoord.cookies.set(cookieNaam, jwt, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
  return antwoord;
}
