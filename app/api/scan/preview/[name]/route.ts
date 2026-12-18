import { sessionUser, unauthorized } from "@/lib/api-auth";
import { readScanFile } from "@/lib/scan/files";
import { readAssessments } from "@/lib/agent/store";
import { magItemZien } from "@/lib/eigenaar";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const user = await sessionUser();
  if (!user) return unauthorized();

  const { name } = await params;
  const download = new URL(request.url).searchParams.get("download") === "1";
  const eigenaren = (await readAssessments()).filter((entry) => entry.scanFilePath === name);
  if (eigenaren.some((entry) => !magItemZien(entry, user))) {
    return Response.json({ error: "Scan niet gevonden." }, { status: 404 });
  }
  try {
    const { buffer, mime } = await readScanFile(name);
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": mime,
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return Response.json({ error: "Scan niet gevonden." }, { status: 404 });
  }
}
