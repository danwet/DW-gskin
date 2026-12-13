import type { ComponentProps } from "react";
import { useRouter } from "./navigatie";

export default function Link({ href = "", onClick, prefetch: _prefetch, ...props }: ComponentProps<"a"> & { prefetch?: boolean }) {
  const router = useRouter();
  return <a {...props} href={href} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || props.target || props.download ||
        !href.startsWith("/") || href.startsWith("/api/") || href.startsWith("//")) return;
    event.preventDefault();
    router.push(href);
  }} />;
}
