import { weekCalendarEvents } from "@/lib/calendar";
import { validTimeZone } from "@/lib/calendar-events";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const timeZone = validTimeZone(url.searchParams.get("timeZone"));
  const events = await weekCalendarEvents(request, timeZone);
  return Response.json(events, { headers: { "Cache-Control": "private, no-store" } });
}
