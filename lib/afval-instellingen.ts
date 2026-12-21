import "server-only";

import { normaliseerAfvalInstellingen, type AfvalInstellingen } from "./afvalkalender";
import { supabaseReadJson, supabaseWriteJson } from "./supabase/kv";

export type OpgeslagenAfvalInstellingen = AfvalInstellingen & { bijgewerkt: string | null };

const sleutel = (userId: string) => `afval-instellingen:${userId}`;

function leeg(): OpgeslagenAfvalInstellingen {
  return { ...normaliseerAfvalInstellingen(null), bijgewerkt: null };
}

export async function leesAfvalInstellingen(userId: string): Promise<OpgeslagenAfvalInstellingen> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(userId));
  if (!doc.ok) throw new Error("Afvalkalender-instellingen konden niet worden gelezen.");
  if (!doc.value) return leeg();
  const waarde = doc.value as { bijgewerkt?: unknown };
  return {
    ...normaliseerAfvalInstellingen(doc.value),
    bijgewerkt: typeof waarde.bijgewerkt === "string" ? waarde.bijgewerkt : null,
  };
}

export async function bewaarAfvalInstellingen(
  userId: string,
  waarden: Partial<AfvalInstellingen>,
): Promise<OpgeslagenAfvalInstellingen> {
  // De volledige invoer komt uit het instellingenscherm. Lukt het lezen van de
  // vorige rij even niet, schrijf dan toch de nieuwe waarden in plaats van de
  // gebruiker met een opslagfout te laten zitten.
  const huidig = await leesAfvalInstellingen(userId).catch(
    () => ({ ...normaliseerAfvalInstellingen(null), bijgewerkt: null }),
  );
  const volgende: OpgeslagenAfvalInstellingen = {
    ...normaliseerAfvalInstellingen({
      url: waarden.url ?? huidig.url,
      postcode: waarden.postcode ?? huidig.postcode,
      huisnummer: waarden.huisnummer ?? huidig.huisnummer,
      bakken: waarden.bakken ?? huidig.bakken,
    }),
    bijgewerkt: new Date().toISOString(),
  };
  let ok = await supabaseWriteJson("dw_user_state", "user_id", sleutel(userId), volgende);
  if (!ok) ok = await supabaseWriteJson("dw_user_state", "user_id", sleutel(userId), volgende);
  if (!ok) throw new Error("Afvalkalender-instellingen konden niet worden opgeslagen.");
  return volgende;
}
