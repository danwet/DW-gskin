/**
 * Blauw vinkje achter de naam: het account is via Google gekoppeld en
 * geverifieerd. De maat is instelbaar, want in de zijbalk is de naam kleiner
 * dan op de instellingenpagina.
 */
export function VerifiedBadge({ size = 17 }: { size?: number }) {
  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full bg-[var(--blue)] text-white"
      style={{ width: size, height: size }}
      aria-label="Geverifieerd Google-account"
      title="Geverifieerd Google-account"
    >
      <svg
        width={size * 0.58}
        height={size * 0.58}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m5 12.5 4.5 4.5L19 7" />
      </svg>
    </span>
  );
}
