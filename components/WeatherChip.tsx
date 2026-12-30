"use client";

import { useApp } from "./AppProvider";

export function WeatherChip({ atelier = false }: { atelier?: boolean }) {
  const { weather, weatherError } = useApp();

  // In het dashboard-ontwerp: één plain lijn-icoontje naast de tekst, in
  // dezelfde stijl als het belletje.
  if (atelier) {
    return (
      <div className="flex items-center gap-1.5" title={weatherError ? `${weather?.city ? weather.city+" · " : ""}Weer tijdelijk niet beschikbaar; laatst bekende gegevens` : weather?.city ? `${weather.condition} · ${weather.city}` : undefined}>
        <span className="text-[14px] font-medium text-[var(--ink)]">
          {weather && !weatherError ? `${weather.temperature}°` : weatherError ? "—" : "…"}
        </span>
        <span className="hidden text-[14px] font-medium text-[var(--ink)] sm:inline">
          {weatherError ? (weather?.city ? `${weather.city} · weer onbekend` : "Weer niet beschikbaar") : weather?.condition ?? "Weer laden"}
        </span>
        <span className="text-[var(--ink)]">
          <WeatherLijnIcon condition={weather?.condition ?? ""} />
        </span>
      </div>
    );
  }

  return (
    <div
      className="flex items-center gap-2.5"
      title={weatherError ? `${weather?.city ? weather.city+" · " : ""}Weer tijdelijk niet beschikbaar; laatst bekende gegevens` : weather?.city ? `${weather.condition} · ${weather.city}` : undefined}
    >
      <span className="text-[var(--orange)]">
        <WeatherIcon condition={weather?.condition ?? ""} />
      </span>
      <span>
        <span className="tnum block text-[14px] leading-none font-semibold text-[var(--ink)]">
          {weather && !weatherError ? `${weather.temperature}°` : weatherError ? "—" : "…"}
        </span>
        <span className="-mt-px block text-[11px] text-[var(--muted)]">
          {weatherError ? (weather?.city ? `${weather.city} · weer onbekend` : "Weer niet beschikbaar") : weather?.condition ?? "Weer laden"}
        </span>
      </span>
    </div>
  );
}

/** Zelfde platte lijnstijl als het belletje: alleen contouren. */
function WeatherLijnIcon({ condition }: { condition: string }) {
  const rainy = /rain|drizzle|shower|storm|motregen/i.test(condition);
  const cloudy = /cloud|overcast|fog|mist/i.test(condition);
  const gemeen = {
    width: 16,
    height: 16,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (rainy) {
    return (
      <svg {...gemeen}>
        <path d="M17.5 13.5A4.5 4.5 0 0 0 16 4.7 6 6 0 0 0 4.6 7 4 4 0 0 0 6.5 15" />
        <path d="M8 17.5v2M12 17.5v3M16 17.5v2" />
      </svg>
    );
  }
  if (cloudy) {
    return (
      <svg {...gemeen}>
        <path d="M17.5 17a4.5 4.5 0 0 0-1.5-8.8A6 6 0 0 0 4.6 9 4 4 0 0 0 6 17h11.5Z" />
      </svg>
    );
  }
  return (
    <svg {...gemeen}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5 5l1.4 1.4M17.6 17.6 19 19M19 5l-1.4 1.4M6.4 17.6 5 19" />
    </svg>
  );
}

function WeatherIcon({ condition }: { condition: string }) {
  const rainy = /rain|drizzle|shower|storm/i.test(condition);
  const cloudy = /cloud|overcast|fog/i.test(condition);
  return (
    <svg width="17" height="17" viewBox="0 0 18 18" aria-hidden="true">
      {rainy ? (
        <>
          <path d="M5 10h8a2.5 2.5 0 0 0 .4-5 3.5 3.5 0 0 0-6.7-1A2.8 2.8 0 0 0 5 10Z" fill="currentColor" />
          <path d="M7 12.5v2M11 12.5v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </>
      ) : cloudy ? (
        <path d="M5 13h8.2A2.8 2.8 0 0 0 14 7.6 3.6 3.6 0 0 0 7.2 6.4 3 3 0 0 0 5 13Z" fill="currentColor" />
      ) : (
        <>
          <circle cx="9" cy="9" r="3.2" fill="currentColor" />
          <path
            d="M9 1.8v1.8M9 14.4v1.8M1.8 9h1.8M14.4 9h1.8M3.6 3.6l1.3 1.3M13.1 13.1l1.3 1.3M14.4 3.6l-1.3 1.3M4.9 13.1l-1.3 1.3"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}
