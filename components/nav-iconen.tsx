"use client";

/**
 * De iconen van de navigatie, op één plek. De zijbalk gebruikt ze op 19 px met
 * een dunne streek; de menubalk onderaan op 20 px met een iets dikkere streek,
 * omdat ze daar los op glas staan.
 */
export type NavIconNaam =
  | "home"
  | "today"
  | "inbox"
  | "agent"
  | "scan"
  | "missed"
  | "save"
  | "done"
  | "user"
  | "mail"
  | "mail-open"
  | "article"
  | "status"
  | "display"
  | "trash";

export function NavIcon({
  name,
  active,
  size = 19,
  stroke = 1.7,
  className,
}: {
  name: NavIconNaam;
  active: boolean;
  size?: number;
  stroke?: number;
  className?: string;
}) {
  // Het icoon volgt zijn label: actief vol, inactief gedempt.
  const color = active ? "var(--ink)" : "var(--muted)";
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: stroke,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className,
  };
  if (name === "home") {
    return (
      <svg {...common} style={{ color }}>
        <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4v-5H9v5H5a1 1 0 0 1-1-1v-9.5Z" />
      </svg>
    );
  }
  if (name === "scan") {
    return (
      <svg {...common} style={{ color }}>
        <path d="M5 3h9l4 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
        <path d="M14 3v4h4" />
        <path d="M4 10h16" />
        <path d="M4 14h16" />
      </svg>
    );
  }
  if (name === "missed") {
    return (
      <svg {...common} style={{ color }}>
        <path d="M4 5h16l-6 7v5l-4 2v-7L4 5Z" />
      </svg>
    );
  }
  if (name === "save") {
    return (
      <svg {...common} style={{ color }}>
        <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1Z" />
      </svg>
    );
  }
  if (name === "done") {
    return (
      <svg {...common} style={{ color }}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="m8.4 12.3 2.4 2.4 4.8-4.9" />
      </svg>
    );
  }
  if (name === "user") {
    return (
      <svg {...common} style={{ color }}>
        <circle cx="12" cy="8.2" r="3.7" />
        <path d="M4.8 20a7.2 7.2 0 0 1 14.4 0" />
      </svg>
    );
  }
  if (name === "mail") {
    return (
      <svg {...common} style={{ color }}>
        <rect x="3" y="5" width="18" height="14" rx="2.5" />
        <path d="m3.9 7.2 7 5.1a2 2 0 0 0 2.2 0l7-5.1" />
      </svg>
    );
  }
  if (name === "mail-open") {
    return (
      <svg {...common} style={{ color }}>
        {/* De klep staat open: een punt boven de romp in plaats van een vlakke bovenkant. */}
        <path d="M3 10 12 3l9 7" />
        <path d="M3 10v9a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-9" />
        <path d="m3.6 20 8.4-6 8.4 6" />
      </svg>
    );
  }
  if (name === "article") {
    return (
      <svg {...common} style={{ color }}>
        {/* Krant/artikel: paginakader met een fotoblok en regels. */}
        <rect x="4" y="5" width="16" height="14" rx="2" />
        <rect x="7" y="8" width="4.6" height="4" rx="0.7" />
        <path d="M14 8.6h3.2" />
        <path d="M14 11.4h3.2" />
        <path d="M7 15.2h10" />
      </svg>
    );
  }
  if (name === "inbox") {
    return (
      <svg {...common} style={{ color }}>
        <rect x="3" y="5" width="18" height="14" rx="2.5" />
        <path d="M3 13h5l1.4 2.4h5.2L16 13h5" />
      </svg>
    );
  }
  if (name === "display") {
    return (
      <svg {...common} style={{ color }}>
        <rect x="3" y="4" width="18" height="12.5" rx="2" />
        <path d="M9 20.5h6M12 16.5v4" />
      </svg>
    );
  }
  if (name === "status") {
    return (
      <svg {...common} style={{ color }}>
        <path d="M3 12h3.4l2.3-5.6 3.9 11.2 2.4-5.6H21" />
      </svg>
    );
  }
  if (name === "trash") {
    return (
      <svg {...common} style={{ color }}>
        <path d="M4 7h16" />
        <path d="M9.5 7V4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V7" />
        <path d="m6.5 7 .8 12a1 1 0 0 0 1 .9h7.4a1 1 0 0 0 1-.9l.8-12" />
        <path d="M10 11v5M14 11v5" />
      </svg>
    );
  }
  if (name === "agent") {
    return (
      <svg {...common} style={{ color }}>
        <path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z" />
        <path d="M19 15l.7 1.8L21.5 17l-1.8.7L19 19.5l-.7-1.8L16.5 17l1.8-.7L19 15Z" />
      </svg>
    );
  }
  return (
    <svg {...common} style={{ color }}>
      <path d="M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6L12 3Z" />
      <path d="M19 15l.7 1.8L21.5 17l-1.8.7L19 19.5l-.7-1.8L16.5 17l1.8-.7L19 15Z" />
    </svg>
  );
}

/** Het tandwiel: instellingen. */
export function GearIcon({ size = 17, stroke = 1.6 }: { size?: number; stroke?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** Het paneel-icoon: zijbalk vastzetten of losmaken. */
export function PanelIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M8 4v16" />
    </svg>
  );
}
