import { useSyncExternalStore } from "react";

function luister(lezer: () => void) {
  window.addEventListener("popstate", lezer);
  return () => window.removeEventListener("popstate", lezer);
}
const snapshot = () => window.location.pathname + window.location.search;
const useLocatie = () => useSyncExternalStore(luister, snapshot);
export const usePathname = () => useLocatie().split("?")[0];
export const useSearchParams = () => new URLSearchParams(useLocatie().split("?")[1]);
const router = {
  push(href: string) {
    window.history.pushState(null, "", href);
    window.dispatchEvent(new Event("popstate"));
  },
  back: () => window.history.back(),
};
export const useRouter = () => router;
