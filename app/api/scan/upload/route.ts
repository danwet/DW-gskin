import { sessionUser, unauthorized } from "@/lib/api-auth";
import { extractTextFromBuffer, parseInvoiceText } from "@/lib/scan/extract";
import { leesFactuurFotoMetModel, leesFactuurMetModel } from "@/lib/scan/ai-factuur";
import { saveScanFile } from "@/lib/scan/files";
import { leesBonnetjeFotoMetModel, leesBonnetjeMetModel } from "@/lib/scan/ai-bonnetje";
import { leegBonnetje } from "@/lib/scan/bonnetje";
import { leesPersoonlijkeInstructies } from "@/lib/agent/persoonlijke-instructies";

export const dynamic = "force-dynamic";

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB
const ALLOWED = new Set(["application/pdf", "image/jpeg", "image/png"]);

async function verwerk(request: Request): Promise<Response> {
  const user = await sessionUser();
  if (!user) return unauthorized();

  const form = await request.formData().catch(() => null);
  const soort = form?.get("soort") === "bonnetje" ? "bonnetje" : "factuur";
  const origineleNaam = form?.get("origineleNaam");
  const weergaveNaam = typeof origineleNaam === "string" && origineleNaam.trim()
    ? origineleNaam.trim().slice(0, 200)
    : "";
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "Geen bestand ontvangen." }, { status: 400 });
  }
  if (!ALLOWED.has(file.type)) {
    return Response.json({ error: "Alleen PDF, JPG of PNG is toegestaan." }, { status: 400 });
  }
  if (file.size === 0) {
    return Response.json({ error: "Het bestand is leeg." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return Response.json({ error: "Het bestand is te groot (maximaal 15 MB)." }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const saved = await saveScanFile(buffer, file.type);
  const instructies = await leesPersoonlijkeInstructies(user.id).catch(() => null);

  let text = "";
  try {
    text = await extractTextFromBuffer(buffer, file.type);
  } catch {
    text = "";
  }

  if (soort === "bonnetje") {
    const vanModel =
      (await leesBonnetjeMetModel(text, instructies).catch(() => null)) ??
      (text.length === 0 && file.type.startsWith("image/")
        ? await leesBonnetjeFotoMetModel(buffer, file.type, instructies).catch(() => null)
        : null);
    const bonnetje = vanModel ?? leegBonnetje();
    return Response.json({
      ok: true,
      soort: "bonnetje",
      scanId: saved.scanId,
      storedName: saved.storedName,
      fileName: weergaveNaam || file.name || saved.storedName,
      mime: saved.mime,
      previewUrl: `/api/scan/preview/${saved.storedName}`,
      bonnetje,
      textReadable: text.length > 0,
      warning: !vanModel
        ? file.type === "application/pdf"
          ? "Geen tekstlaag gevonden in deze bon. Vul de gegevens hieronder handmatig in."
          : "De bon kon niet automatisch worden gelezen. Vul de gegevens hieronder aan."
        : null,
    });
  }

  // Eerst het model laten lezen: dat begrijpt een factuurlayout met een totaal
  // onderaan beter dan patronen. De regelgebaseerde lezer vult aan wat het model
  // leeg laat, en is de enige bron als er geen model is geconfigureerd.
  const basis = parseInvoiceText(text);
  // Een foto heeft geen tekstlaag: die laat het model naar het beeld kijken.
  const vanModel =
    (await leesFactuurMetModel(text, instructies).catch(() => null)) ??
    (text.length === 0 && file.type.startsWith("image/")
      ? await leesFactuurFotoMetModel(buffer, file.type, instructies).catch(() => null)
      : null);
  const extracted = vanModel
    ? {
        lines: vanModel.lines,
        vat: vanModel.vat,
        supplier: vanModel.supplier || basis.supplier,
        invoiceNumber: vanModel.invoiceNumber || basis.invoiceNumber,
        invoiceDate: vanModel.invoiceDate || basis.invoiceDate,
        dueDate: vanModel.dueDate || basis.dueDate,
        dueDateSource: vanModel.dueDate ? "Staat op de factuur" : basis.dueDateSource,
        amount: vanModel.amount ?? basis.amount,
        currency: vanModel.currency || basis.currency,
        iban: vanModel.iban || basis.iban,
        reference: vanModel.reference || basis.reference,
        senderSays: vanModel.senderSays || basis.senderSays,
        soort: vanModel.soort || basis.soort || "",
        overtreding: vanModel.overtreding || basis.overtreding || "",
        korteOvertreding: vanModel.korteOvertreding || basis.korteOvertreding || "",
        kenteken: vanModel.kenteken || basis.kenteken || "",
      }
    : basis;

  return Response.json({
    ok: true,
    scanId: saved.scanId,
    storedName: saved.storedName,
    fileName: weergaveNaam || file.name || saved.storedName,
    mime: saved.mime,
    previewUrl: `/api/scan/preview/${saved.storedName}`,
    extracted,
    textReadable: text.length > 0,
    // Een foto wordt door het model gelezen; lukt dat niet, dan blijft het
    // formulier gewoon leeg zonder melding. Alleen een PDF zonder tekstlaag
    // zegt nog iets, want daar valt niets aan te doen.
    warning:
      text.length === 0 && !vanModel && file.type === "application/pdf"
        ? "Geen tekstlaag gevonden in deze PDF. Vul de gegevens hieronder handmatig in."
        : null,
  });
}

export async function POST(request: Request) {
  try {
    return await verwerk(request);
  } catch (error) {
    console.warn("Scan uploaden mislukt:", error);
    return Response.json(
      { error: "De factuur kon niet worden gelezen. Probeer het opnieuw." },
      { status: 500 },
    );
  }
}
