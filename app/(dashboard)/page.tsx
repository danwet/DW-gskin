import { TodayView } from "@/components/TodayView";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string }>;
}) {
  const { open } = await searchParams;
  return <TodayView openId={typeof open === "string" ? open : null} />;
}
