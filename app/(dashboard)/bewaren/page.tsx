import { BewarenView } from "@/components/BewarenView";

export default async function BewarenPage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string }>;
}) {
  const { open } = await searchParams;
  return <BewarenView openId={typeof open === "string" ? open : null} />;
}
