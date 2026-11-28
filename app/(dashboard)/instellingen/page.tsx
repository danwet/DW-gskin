import { Suspense } from "react";
import { InstellingenView } from "@/components/InstellingenView";

export default function InstellingenPagina() {
  // useSearchParams vraagt om een grens; de pagina zelf is verder dynamisch.
  return (
    <Suspense fallback={null}>
      <InstellingenView />
    </Suspense>
  );
}
