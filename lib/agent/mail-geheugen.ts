import "server-only";
import { dbClient } from "../supabase/db";
import { mailGeheugenSchema, type MailGeheugen } from "./mail-voorkeur";

const tabel = "dw_user_state";
const sleutel = (userId: string) => `mailgeheugen:${userId}`;

async function lees(client: Awaited<ReturnType<typeof dbClient>>, id: string) {
  const { data, error } = await client.from(tabel).select("data").eq("user_id", id).maybeSingle();
  if (error) throw new Error("Mailgeheugen kon niet worden geladen.");
  return data ? mailGeheugenSchema.parse(data.data) : null;
}

export async function leesMailGeheugen(userId: string): Promise<MailGeheugen> {
  const resultaat = await lees(await dbClient(), sleutel(userId));
  return resultaat ?? { voorkeuren: [], correcties: {} };
}

export async function wijzigMailGeheugen(userId: string, wijzig: (geheugen: MailGeheugen) => void) {
  const id = sleutel(userId);
  const client = await dbClient();
  for (let poging = 0; poging < 4; poging++) {
    const huidig = await lees(client, id);
    const geheugen: MailGeheugen = huidig ?? { voorkeuren: [], correcties: {} };
    wijzig(geheugen);
    const waarden = {
      data: { ...geheugen, revisie: (huidig?.revisie ?? 0) + 1 },
      updated_at: new Date().toISOString(),
    };
    if (!huidig) {
      const { error } = await client.from(tabel).insert({ user_id: id, ...waarden });
      if (!error) return geheugen;
      if (error.code === "23505") continue;
      break;
    }
    const update = client.from(tabel).update(waarden).eq("user_id", id);
    const vergelijk = huidig.revisie === undefined ? update.is("data->>revisie", null) :
      update.eq("data->>revisie", String(huidig.revisie));
    const { data, error } = await vergelijk.select("user_id").maybeSingle();
    if (error) break;
    if (data) return geheugen;
  }
  throw new Error("Mailgeheugen kon niet worden opgeslagen.");
}
