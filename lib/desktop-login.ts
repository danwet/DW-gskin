import "server-only";
import { z } from "zod/v4";

const nonce = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const desktopAanvraag = z.object({
  port: z.coerce.number().int().min(1024).max(65535),
  challenge: nonce,
  state: nonce,
});
export const desktopInwisseling = z.object({ code: z.string().min(32).max(50000), verifier: nonce });
export const desktopSalt = "gskin-desktop-handoff-v1";
export const desktopSessieHapje = /^(__Secure-)?authjs\.session-token(?:\.\d+)?$/;
