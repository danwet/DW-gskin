import { HandledView } from "@/components/HandledView";

export default async function HandledPage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string }>;
}) {
  const { open } = await searchParams;
  return <HandledView openId={typeof open === "string" ? open : null} />;
}
