import "server-only";

import { supabaseReadJson, supabaseWriteJson } from "../supabase/kv";
import {
  normaliseerPersoonlijkeInstructies,
  type PersoonlijkeInstructies,
} from "../persoonlijke-instructies";

const sleutel = (userId: string) => `persoonlijke-instructies:${userId}`;

export async function leesPersoonlijkeInstructies(userId: string): Promise<PersoonlijkeInstructies> {
  const doc = await supabaseReadJson("dw_user_state", "user_id", sleutel(userId));
  if (!doc.ok || !doc.value) return normaliseerPersoonlijkeInstructies(null);
  return normaliseerPersoonlijkeInstructies(doc.value);
}

export async function bewaarPersoonlijkeInstructies(
  userId: string,
  waarden: Pick<PersoonlijkeInstructies, "werkafspraken" | "persoonlijkeDetails">,
): Promise<PersoonlijkeInstructies> {
  const huidig = await leesPersoonlijkeInstructies(userId);
  const volgende: PersoonlijkeInstructies = {
    ...huidig,
    ...waarden,
    bijgewerkt: new Date().toISOString(),
  };
  const ok = await supabaseWriteJson("dw_user_state", "user_id", sleutel(userId), volgende);
  if (!ok) throw new Error("Persoonlijke instellingen konden niet worden opgeslagen.");
  return volgende;
}
